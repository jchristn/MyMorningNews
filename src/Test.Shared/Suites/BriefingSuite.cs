namespace Test.Shared.Suites
{
    using System;
    using System.Collections.Generic;
    using System.Diagnostics;
    using System.Linq;
    using System.Threading;
    using System.Threading.Tasks;
    using MyMorningNews.Core.Briefings;
    using MyMorningNews.Core.Enums;
    using MyMorningNews.Core.Models;
    using MyMorningNews.Core.Requests;
    using MyMorningNews.Core.Responses;
    using MyMorningNews.Server;
    using Test.Shared.Helpers;
    using Touchstone.Core;

    /// <summary>
    /// Briefings, templates, and editions (plan section 21): the template format, safe rendering, run briefings with
    /// citations and files, editions with fresh research and schedules, model fallbacks, pinning, and regeneration.
    /// </summary>
    public static class BriefingSuite
    {
        private const string S = "Briefings";

        /// <summary>
        /// Build the suite.
        /// </summary>
        /// <returns>Suite.</returns>
        public static TestSuiteDescriptor Create()
        {
            return new TestSuiteDescriptor(S, "Briefings, templates, and editions", new[]
            {
                Cases.Case(S, "SupportReport", "Failed briefing reports enforce ownership, queue once, escape details, and deliver through the support outbox", SupportReportAsync),
                Cases.Case(S, "CatalogOwnerNoEdition", "The system briefings workspace never gets a Morning News edition", CatalogOwnerNoEditionAsync),
                Cases.Case(S, "TemplateFormat", "Default templates parse; errors and warnings carry line numbers", TemplateFormatAsync, "fast"),
                Cases.Case(S, "SafeMarkdown", "Markdown renders to HTML without letting markup or unsafe links through", SafeMarkdownAsync, "fast"),
                Cases.Case(S, "RunBriefing", "A run composes a briefing with sections, numbered citations, items, and Markdown and HTML files", RunBriefingAsync),
                Cases.Case(S, "TemplatesApi", "Templates are listed, validated, created, versioned, rolled back, reset, exported, and protected", TemplatesApiAsync),
                Cases.Case(S, "EditionCompose", "An edition composes from its template; a failed section falls back to a plain list; previews save nothing", EditionComposeAsync),
                Cases.Case(S, "FreshResearch", "Fresh research runs first and the briefing waits for it", FreshResearchAsync),
                Cases.Case(S, "EditionSchedule", "New users get Morning News, and a due edition schedule queues a briefing", EditionScheduleAsync),
                Cases.Case(S, "PinRegenerateDelete", "Briefings pin within the cap, regenerate expired files, and delete with their files", PinRegenerateDeleteAsync)
            });
        }

        private static async Task SupportReportAsync(CancellationToken token)
        {
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Tenant tenant = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
            TestUser owner = await TestFixtures.CreateUserAsync(admin, tenant.Id, false, token).ConfigureAwait(false);
            TestUser other = await TestFixtures.CreateUserAsync(admin, tenant.Id, false, token).ConfigureAwait(false);
            Briefing briefing = await server.Context.Database.Briefings.CreateAsync(new Briefing
            {
                TenantId = tenant.Id, UserId = owner.User.Id, Title = "Failed <briefing>",
                Status = BriefingStatusEnum.Failed, ErrorMessage = "Model unavailable <script>error</script>"
            }, token).ConfigureAwait(false);
            string route = "/v1.0/api/briefings/" + briefing.Id + "/support";
            bool enabled = server.Context.Settings.Email.Enabled;
            EmailProviderEnum provider = server.Context.Settings.Email.Provider;
            string recipient = server.Context.Settings.Email.SupportRecipient;
            try
            {
                server.Context.Settings.Email.Enabled = true;
                server.Context.Settings.Email.Provider = EmailProviderEnum.File;
                server.Context.Settings.Email.SupportRecipient = "support@example.test";
                (await other.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(404, "another user cannot share this briefing");
                Tenant anotherTenant = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
                TestUser outsider = await TestFixtures.CreateUserAsync(admin, anotherTenant.Id, false, token).ConfigureAwait(false);
                (await outsider.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(404, "another tenant cannot share this briefing");
                server.Context.Settings.Email.Enabled = false;
                (await owner.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(503, "disabled email is reported honestly");
                server.Context.Settings.Email.Enabled = true;
                server.Context.Settings.Email.SupportRecipient = "";
                (await owner.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(503, "missing recipient is unavailable");
                server.Context.Settings.Email.SupportRecipient = "Support <support@example.test>";
                SupportReportResponse report = (await owner.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(202, "queue support report").Json<SupportReportResponse>();
                SupportReportResponse duplicate = (await owner.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(202, "repeat is idempotent").Json<SupportReportResponse>();
                Assert.Equal(report.Id, duplicate.Id, "same report for repeated requests");
                Assert.Equal(EmailStatusEnum.Queued, report.Status, "queued, not yet delivered");
                List<EmailMessage> messages = (await server.Context.Database.EmailMessages.EnumerateAsync(new EmailMessageFilter { TenantId = tenant.Id, BriefingId = briefing.Id }, token).ConfigureAwait(false)).Objects;
                Assert.Equal(1, messages.Count, "only one email");
                EmailMessage message = messages[0];
                Assert.True(message.Recipient == "support@example.test" && message.Template == EmailTemplateEnum.BriefingSupport, "fixed configured recipient and template");
                Assert.True(message.RenderedText!.Contains(owner.User.Email, StringComparison.Ordinal) && message.RenderedText.Contains(briefing.Id, StringComparison.Ordinal) && message.RenderedText.Contains(briefing.ErrorMessage!, StringComparison.Ordinal), "reporter and failure details forwarded");
                Assert.True(message.RenderedHtml!.Contains("&lt;script&gt;", StringComparison.Ordinal) && !message.RenderedHtml.Contains("<script>", StringComparison.Ordinal), "HTML safely encoded");
                Assert.True(!message.RenderedText.Contains(owner.Password, StringComparison.Ordinal), "no account password in report");
                await server.Context.Email.DeliverDueAsync(DateTime.UtcNow, token).ConfigureAwait(false);
                message = (await server.Context.Database.EmailMessages.ReadAsync(tenant.Id, message.Id, token).ConfigureAwait(false))!;
                Assert.Equal(EmailStatusEnum.Sent, message.Status, "File provider delivered the support report without sending real mail");
                briefing.Status = BriefingStatusEnum.Ready;
                await server.Context.Database.Briefings.UpdateAsync(briefing, token).ConfigureAwait(false);
                (await owner.Client.PostAsync(route, null, token).ConfigureAwait(false)).Expect(409, "ready briefings cannot be reported as failed");
            }
            finally
            {
                server.Context.Settings.Email.Enabled = enabled;
                server.Context.Settings.Email.Provider = provider;
                server.Context.Settings.Email.SupportRecipient = recipient;
            }
        }

        private static Task TemplateFormatAsync(CancellationToken token)
        {
            foreach (KeyValuePair<string, string> d in DefaultTemplateCatalog.All())
            {
                BriefingTemplateDefinition def = TemplateParser.Parse(d.Value);
                Assert.True(!TemplateParser.HasErrors(def), d.Key + " parses: " + String.Join("; ", def.Problems.Select(p => p.Line + " " + p.Message)));
                Assert.True(def.Sections.Count >= 4 && def.Sections.Last().Directive.Source == "citations", d.Key + " sections");
            }

            BriefingTemplateDefinition mn = TemplateParser.Parse(DefaultTemplateCatalog.Get(DefaultTemplateCatalog.MorningNews));
            Assert.True(mn.Name == "Morning News" && mn.Audio.Enabled && mn.Audio.Format == "two-host" && mn.Audio.TargetMinutes == 8 && mn.Audio.Intro!.StartsWith("Good morning", StringComparison.Ordinal), "front matter");
            TemplateSection top = mn.Sections[0];
            Assert.True(top.Key == "top-of-the-news" && top.Directive.Source == "findings" && top.Directive.Tier == "MustRead" && top.Directive.Limit == 5 && top.Instruction.StartsWith("Lead with", StringComparison.Ordinal), "directive and instruction");
            Assert.True(mn.Sections[1].Directive.Group == "topic" && mn.Title == "{{edition.name}} for {{date.long}}" && mn.OpeningInstruction.Length > 0, "group, title, opening");

            string bad = "---\nname: Bad\nlength: huge\ncolor: blue\n---\n# {{edition.nam}}\n\n## One\n<!-- mmn:section source=findings limit=99 flavor=x -->\n\n## Two\n<!-- mmn:section source=predictions status=later -->\n<!-- mmn:sectoin source=x -->\n";
            BriefingTemplateDefinition b = TemplateParser.Parse(bad);
            Assert.True(TemplateParser.HasErrors(b), "bad template has errors");
            Dictionary<int, string> byLine = b.Problems.Where(p => !p.IsWarning).GroupBy(p => p.Line).ToDictionary(g => g.Key, g => String.Join(" | ", g.Select(p => p.Message)));
            Assert.True(byLine.ContainsKey(3) && byLine[3].Contains("length", StringComparison.Ordinal), "line 3 length");
            Assert.True(byLine.ContainsKey(4) && byLine[4].Contains("color", StringComparison.Ordinal), "line 4 unknown option");
            Assert.True(byLine.ContainsKey(6) && byLine[6].Contains("edition.nam", StringComparison.Ordinal), "line 6 unknown variable");
            Assert.True(byLine.ContainsKey(9) && byLine[9].Contains("limit", StringComparison.Ordinal) && byLine[9].Contains("flavor", StringComparison.Ordinal), "line 9 limit and attribute: " + byLine.GetValueOrDefault(9));
            Assert.True(byLine.ContainsKey(12) && byLine[12].Contains("status", StringComparison.Ordinal), "line 12 status");
            Assert.True(byLine.ContainsKey(13), "line 13 misspelled directive");
            Assert.True(TemplateParser.Parse("## Only\nFree text.").Problems.All(p => p.IsWarning), "minimal template has only warnings");
            Assert.True(TemplateParser.HasErrors(TemplateParser.Parse("")) && TemplateParser.HasErrors(TemplateParser.Parse("# Title only")), "empty and no-section templates fail");
            Assert.Equal("top-of-the-news", TemplateParser.Slug("Top of the news!"), "slug");
            return Task.CompletedTask;
        }

        private static Task SafeMarkdownAsync(CancellationToken token)
        {
            string html = SafeMarkdown.ToHtml("# Title\n\nHello **bold** and *it* and `x<y`.\n\n- [ok](https://example.com/a?b=1&c=2)\n- [bad](javascript:void)\n- [worse](javascript:alert(1))\n\n<script>alert(1)</script>\n\n> quoted\n\n1. one\n2. two\n\n---");
            Assert.True(html.Contains("<h1>Title</h1>", StringComparison.Ordinal) && html.Contains("<strong>bold</strong>", StringComparison.Ordinal) && html.Contains("<em>it</em>", StringComparison.Ordinal), "inline: " + html);
            Assert.True(html.Contains("<code>x&lt;y</code>", StringComparison.Ordinal), "code encoded");
            Assert.True(html.Contains("<a href=\"https://example.com/a?b=1&amp;c=2\">ok</a>", StringComparison.Ordinal), "safe link");
            Assert.True(!html.Contains("href=\"javascript", StringComparison.OrdinalIgnoreCase) && html.Contains("<li>bad</li>", StringComparison.Ordinal), "unsafe links never become links: " + html);
            Assert.True(!html.Contains("<script>", StringComparison.Ordinal) && html.Contains("&lt;script&gt;", StringComparison.Ordinal), "raw HTML shown as text");
            Assert.True(html.Contains("<blockquote><p>quoted</p>", StringComparison.Ordinal) && html.Contains("<ol>", StringComparison.Ordinal) && html.Contains("<hr>", StringComparison.Ordinal), "blocks");
            Assert.True(SafeMarkdown.ToHtml("# A", 1).Contains("<h2>A</h2>", StringComparison.Ordinal), "heading offset");
            string page = BriefingHtmlRenderer.Render("T <x>", "# T\n\nBody", "Nov 19, 2026");
            Assert.True(page.Contains("<title>T &lt;x&gt;</title>", StringComparison.Ordinal) && page.Contains("prefers-color-scheme:dark", StringComparison.Ordinal) && page.Contains("© 2026 Lattice AI LLC", StringComparison.Ordinal)
                && page.Contains("class=\"meta\"", StringComparison.Ordinal), "report page");
            return Task.CompletedTask;
        }

        private static async Task<Briefing> RunBriefingForAsync(PipelineFixture f, Run run, CancellationToken token)
        {
            EnumerationResult<Briefing> list = (await f.User.Client.GetAsync("/v1.0/api/briefings?runId=" + run.Id, token).ConfigureAwait(false)).Expect(200, "briefings by run").Json<EnumerationResult<Briefing>>();
            Assert.Equal(1, list.Objects.Count, "one briefing for the run");
            return list.Objects[0];
        }

        private static async Task RunBriefingAsync(CancellationToken token)
        {
            PipelineFixture f = await PipelineSuite.FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            Run run = await PipelineSuite.RunAsync(f, token).ConfigureAwait(false);
            Assert.True(run.Status == RunStatusEnum.Completed, "run completed: " + run.Status + " " + run.Summary);
            Briefing listed = await RunBriefingForAsync(f, run, token).ConfigureAwait(false);
            Assert.True(listed.Kind == BriefingKindEnum.Run && listed.Status == BriefingStatusEnum.Ready && listed.Markdown == null && listed.ItemCount >= 3 && listed.ModelFallbacks == 0, "listed without Markdown");

            BriefingDetailResponse d = (await f.User.Client.GetAsync("/v1.0/api/briefings/" + listed.Id, token).ConfigureAwait(false)).Expect(200, "detail").Json<BriefingDetailResponse>();
            string md = d.Briefing.Markdown!;
            Assert.True(md.StartsWith("# " + f.Topic.Name + ": ", StringComparison.Ordinal), "title from the run template: " + md.Split('\n')[0]);
            Assert.True(md.Contains("Rebates moved today.", StringComparison.Ordinal), "model opening");
            Assert.True(md.Contains("## What is new\n\nWritten What is new section citing [1].", StringComparison.Ordinal), "section body with the repeated heading removed");
            Assert.True(md.Contains("## Sources\n\n1. [", StringComparison.Ordinal) && md.Contains("/news/a.html)", StringComparison.Ordinal) && md.Contains("2. [Efficiency standards tighten]", StringComparison.Ordinal), "numbered citations resolve: " + md);
            Assert.True(d.Sections.First().SectionKey == "opening" && d.Sections.Any(s => s.SectionKey == "what-is-new") && d.Sections.Any(s => s.Source == "citations"), "sections saved");
            List<BriefingItem> findings = d.Items.Where(i => i.ItemType == BriefingItemTypeEnum.Finding).ToList();
            Assert.True(findings.Count == 2 && findings.Select(i => i.CitationNumber).OrderBy(n => n).SequenceEqual(new int?[] { 1, 2 }), "finding items with citation numbers");
            Assert.True(d.Items.Any(i => i.ItemType == BriefingItemTypeEnum.Prediction) && d.Items.Any(i => i.ItemType == BriefingItemTypeEnum.Suggestion), "prediction and suggestion items");
            Assert.True(d.Files.Count == 2 && !d.FilesExpired && d.Files.All(a => a.ExpiresUtc > DateTime.UtcNow.AddDays(364)), "two files kept 365 days");
            Assert.True(d.TopicName == f.Topic.Name && d.Briefing.WordCount > 10 && d.Briefing.ReadMinutes >= 1, "topic name and counts");
            Assert.True(d.Items.All(i => d.ItemTitles.ContainsKey(i.ItemId)) && d.ItemTitles.Values.Contains("Heat pump rebates expand"), "item titles");
            BriefingItem sug = d.Items.First(i => i.ItemType == BriefingItemTypeEnum.Suggestion);
            Assert.Equal("Check rebate eligibility", (await f.User.Client.GetAsync("/v1.0/api/suggestions/" + sug.ItemId, token).ConfigureAwait(false)).Expect(200, "read suggestion").Json<Suggestion>().Title, "suggestion by id");

            TestResponse mdFile = (await f.User.Client.GetAsync("/v1.0/api/briefings/" + listed.Id + "/download?format=md", token).ConfigureAwait(false)).Expect(200, "markdown download");
            Assert.True(mdFile.Headers.GetValueOrDefault("Access-Control-Expose-Headers", String.Empty).Contains("Content-Disposition", StringComparison.Ordinal), "file name readable by the browser");
            Assert.True(mdFile.Body == md && mdFile.Headers["Content-Type"].StartsWith("text/markdown", StringComparison.Ordinal) && mdFile.Headers["Content-Disposition"].Contains(".md", StringComparison.Ordinal), "markdown file");
            TestResponse html = (await f.User.Client.GetAsync("/v1.0/api/briefings/" + listed.Id + "/download?format=html", token).ConfigureAwait(false)).Expect(200, "html download");
            Assert.True(html.Body.Contains("<h2>Sources</h2>", StringComparison.Ordinal) && html.Body.Contains("min read", StringComparison.Ordinal) && html.Body.Contains("© 2026 Lattice AI LLC", StringComparison.Ordinal), "html report");
            (await f.User.Client.GetAsync("/v1.0/api/briefings/" + listed.Id + "/download?format=pdf", token).ConfigureAwait(false)).Expect(400, "unknown format");
            EnumerationResult<LlmCall> calls = (await f.User.Client.GetAsync("/v1.0/api/llm-calls?pageSize=200", token).ConfigureAwait(false)).Json<EnumerationResult<LlmCall>>();
            Assert.True(calls.Objects.Count(c => c.BriefingId == listed.Id) >= 3 && calls.Objects.Any(c => c.BriefingId == listed.Id && c.PromptKey == "briefing.compose"), "composition calls attributed to the briefing");

            TestUser other = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), f.Topic.TenantId, false, token).ConfigureAwait(false);
            (await other.Client.GetAsync("/v1.0/api/briefings/" + listed.Id, token).ConfigureAwait(false)).Expect(404, "another member cannot read it");
            Assert.Equal(0, (await other.Client.GetAsync("/v1.0/api/briefings", token).ConfigureAwait(false)).Json<EnumerationResult<Briefing>>().Objects.Count, "another member lists none");
            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Assert.True((await admin.GetAsync("/v1.0/api/briefings?mine=true&pageSize=500", token).ConfigureAwait(false)).Json<EnumerationResult<Briefing>>().Objects.All(x => x.Id != listed.Id), "mine=true limits an administrator to their own");
        }

        private static async Task TemplatesApiAsync(CancellationToken token)
        {
            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Tenant t = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
            TestUser ta = await TestFixtures.CreateUserAsync(admin, t.Id, true, token).ConfigureAwait(false);
            TestUser member = await TestFixtures.CreateUserAsync(admin, t.Id, false, token).ConfigureAwait(false);
            EnumerationResult<BriefingTemplate> list = (await member.Client.GetAsync("/v1.0/api/briefing-templates", token).ConfigureAwait(false)).Expect(200, "list").Json<EnumerationResult<BriefingTemplate>>();
            Assert.True(list.Objects.Count == 3 && list.Objects.All(x => x.UserId == null && x.DefaultKey != null) && list.Objects.Count(x => x.IsDefault) == 1, "three shared defaults");
            BriefingTemplate morning = list.Objects.Single(x => x.DefaultKey == "morning-news");

            TemplateValidationResponse v = (await member.Client.PostAsync("/v1.0/api/briefing-templates/validate", new { content = "## A\n<!-- mmn:section source=nope -->" }, token).ConfigureAwait(false))
                .Expect(200, "validate").Json<TemplateValidationResponse>();
            Assert.True(!v.Valid && v.Problems.Any(p => p.Line == 2 && !p.IsWarning), "validation problems with lines");
            TestResponse badCreate = (await member.Client.PostAsync("/v1.0/api/briefing-templates", new { content = "## A\n<!-- mmn:section limit=0 -->" }, token).ConfigureAwait(false)).Expect(400, "invalid create");
            Assert.True(badCreate.Body.Contains("TemplateInvalid", StringComparison.Ordinal) && badCreate.Body.Contains("line 2", StringComparison.Ordinal), "error with line details: " + badCreate.Body);

            string mine = "---\nname: My Brief\ntone: warm\n---\n# {{topic.name}}\n\n## Highlights\n<!-- mmn:section source=findings limit=3 -->\nShort.\n";
            TemplateDetailResponse created = (await member.Client.PostAsync("/v1.0/api/briefing-templates", new { content = mine }, token).ConfigureAwait(false)).Expect(201, "create").Json<TemplateDetailResponse>();
            Assert.True(created.Template.Name == "My Brief" && created.Template.UserId == member.User.Id && !created.Shared && created.Sections.Count == 1, "personal template");
            (await member.Client.PostAsync("/v1.0/api/briefing-templates", new { content = mine }, token).ConfigureAwait(false)).Expect(409, "duplicate name");
            TemplateDetailResponse saved = (await member.Client.PutAsync("/v1.0/api/briefing-templates/" + created.Template.Id, new { content = mine.Replace("limit=3", "limit=4"), changeNote = "More" }, token).ConfigureAwait(false))
                .Expect(200, "save").Json<TemplateDetailResponse>();
            Assert.True(saved.Template.CurrentVersion == 2 && saved.Sections[0].Directive.Limit == 4, "version 2");
            List<BriefingTemplateVersion> versions = (await member.Client.GetAsync("/v1.0/api/briefing-templates/" + created.Template.Id + "/versions", token).ConfigureAwait(false)).Json<EnumerationResult<BriefingTemplateVersion>>().Objects;
            Assert.True(versions.Count == 2 && versions[0].Version == 2 && versions[0].ChangeNote == "More", "versions newest first");
            TemplateDetailResponse rolled = (await member.Client.PostAsync("/v1.0/api/briefing-templates/" + created.Template.Id + "/rollback", new { version = 1 }, token).ConfigureAwait(false))
                .Expect(200, "rollback").Json<TemplateDetailResponse>();
            Assert.True(rolled.Template.CurrentVersion == 3 && rolled.Sections[0].Directive.Limit == 3, "rolled back as version 3");
            TestResponse export = (await member.Client.GetAsync("/v1.0/api/briefing-templates/" + created.Template.Id + "/export", token).ConfigureAwait(false)).Expect(200, "export");
            Assert.True(export.Body == mine && export.Headers["Content-Disposition"].Contains("my-brief.md", StringComparison.Ordinal), "export file");
            (await ta.Client.GetAsync("/v1.0/api/briefing-templates/" + created.Template.Id, token).ConfigureAwait(false)).Expect(200, "tenant admin can read it");
            Assert.Equal(1, (await member.Client.GetAsync("/v1.0/api/briefing-templates?scope=mine", token).ConfigureAwait(false)).Json<EnumerationResult<BriefingTemplate>>().Objects.Count, "scope mine");
            Assert.Equal(3, (await member.Client.GetAsync("/v1.0/api/briefing-templates?scope=shared", token).ConfigureAwait(false)).Json<EnumerationResult<BriefingTemplate>>().Objects.Count, "scope shared");
            Assert.Equal(1, (await member.Client.GetAsync("/v1.0/api/briefing-templates?search=one-time", token).ConfigureAwait(false)).Json<EnumerationResult<BriefingTemplate>>().Objects.Count, "search");
            string other = mine.Replace("My Brief", "Front Matter Name");
            TemplateDetailResponse named = (await member.Client.PostAsync("/v1.0/api/briefing-templates", new { content = other, name = "Given Name" }, token).ConfigureAwait(false)).Expect(201, "create with a name").Json<TemplateDetailResponse>();
            TemplateDetailResponse kept = (await member.Client.PutAsync("/v1.0/api/briefing-templates/" + named.Template.Id, new { content = other.Replace("limit=3", "limit=5") }, token).ConfigureAwait(false)).Expect(200, "edit").Json<TemplateDetailResponse>();
            Assert.Equal("Given Name", kept.Template.Name, "a given name survives edits that leave the front matter name alone");
            TemplateDetailResponse renamed = (await member.Client.PutAsync("/v1.0/api/briefing-templates/" + named.Template.Id, new { content = other.Replace("Front Matter Name", "Newer Name") }, token).ConfigureAwait(false)).Expect(200, "rename").Json<TemplateDetailResponse>();
            Assert.Equal("Newer Name", renamed.Template.Name, "changing the front matter name renames");
            (await member.Client.DeleteAsync("/v1.0/api/briefing-templates/" + named.Template.Id, token).ConfigureAwait(false)).Expect(204, "delete the extra template");
            Assert.True(created.Title == "{{topic.name}}" && saved.Audio != null, "detail carries title and audio");

            (await member.Client.PutAsync("/v1.0/api/briefing-templates/" + morning.Id, new { content = mine }, token).ConfigureAwait(false)).Expect(403, "members cannot change shared templates");
            (await member.Client.PostAsync("/v1.0/api/briefing-templates", new { content = mine.Replace("My Brief", "Shared One"), shared = true }, token).ConfigureAwait(false)).Expect(403, "members cannot create shared templates");
            string edited = DefaultTemplateCatalog.Get("morning-news").Replace("limit=5 order=relevance", "limit=3 order=relevance");
            TemplateDetailResponse customized = (await ta.Client.PutAsync("/v1.0/api/briefing-templates/" + morning.Id, new { content = edited }, token).ConfigureAwait(false)).Expect(200, "admin edits shared").Json<TemplateDetailResponse>();
            Assert.True(customized.Template.Customized && customized.Sections[0].Directive.Limit == 3, "customized");
            TemplateDetailResponse reset = (await ta.Client.PostAsync("/v1.0/api/briefing-templates/" + morning.Id + "/reset", null, token).ConfigureAwait(false)).Expect(200, "reset").Json<TemplateDetailResponse>();
            Assert.True(!reset.Template.Customized && reset.Content == DefaultTemplateCatalog.Get("morning-news"), "reset to default");
            (await ta.Client.DeleteAsync("/v1.0/api/briefing-templates/" + morning.Id, token).ConfigureAwait(false)).Expect(409, "defaults cannot be deleted");
            (await member.Client.DeleteAsync("/v1.0/api/briefing-templates/" + created.Template.Id, token).ConfigureAwait(false)).Expect(204, "delete mine");
            (await member.Client.GetAsync("/v1.0/api/briefing-templates/" + created.Template.Id, token).ConfigureAwait(false)).Expect(404, "deleted");
        }

        private static async Task<EditionResponse> CreateEditionAsync(PipelineFixture f, string name, bool fresh, string? templateId, CancellationToken token)
        {
            EditionResponse e = (await f.User.Client.PostAsync("/v1.0/api/editions", new { name = name, freshResearchBeforeCompose = fresh, lookbackHours = 48, briefingTemplateId = templateId }, token).ConfigureAwait(false))
                .Expect(201, "create edition").Json<EditionResponse>();
            return (await f.User.Client.PutAsync("/v1.0/api/editions/" + e.Edition.Id + "/topics", new { topicIds = new[] { f.Topic.Id } }, token).ConfigureAwait(false)).Expect(200, "topics").Json<EditionResponse>();
        }

        private static async Task<Briefing> ComposeNowAsync(PipelineFixture f, string editionId, CancellationToken token, bool wait = true)
        {
            Briefing queued = (await f.User.Client.PostAsync("/v1.0/api/editions/" + editionId + "/compose", null, token).ConfigureAwait(false)).Expect(202, "compose").Json<Briefing>();
            Assert.True(queued.Status == BriefingStatusEnum.Queued && queued.Kind == BriefingKindEnum.Edition, "queued");
            if (wait) return await BriefingWaiter.FinishAsync(f.Server, queued.TenantId, queued.Id, token).ConfigureAwait(false);
            await f.Server.Context.Briefings.ProcessQueuedAsync(DateTime.UtcNow, new[] { queued.TenantId }, token).ConfigureAwait(false);
            return (await f.Server.Context.Database.Briefings.ReadAsync(queued.TenantId, queued.Id, token).ConfigureAwait(false))!;
        }

        private static async Task EditionComposeAsync(CancellationToken token)
        {
            PipelineFixture f = await PipelineSuite.FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            await PipelineSuite.RunAsync(f, token).ConfigureAwait(false);
            EditionResponse e = await CreateEditionAsync(f, "Weekday Heat", false, null, token).ConfigureAwait(false);
            Assert.True(e.Topics.Count == 1 && e.CoveredTopicIds.SequenceEqual(new[] { f.Topic.Id }), "topics set");
            (await f.User.Client.PutAsync("/v1.0/api/editions/" + e.Edition.Id + "/topics", new { topicIds = new[] { "top_missing" } }, token).ConfigureAwait(false)).Expect(400, "unknown topic");

            Briefing b = await ComposeNowAsync(f, e.Edition.Id, token).ConfigureAwait(false);
            Assert.True(b.Status == BriefingStatusEnum.Ready && b.EditionId == e.Edition.Id && b.ModelFallbacks == 0, "composed: " + b.Status + " " + b.ErrorMessage);
            Assert.True(b.Markdown!.StartsWith("# Weekday Heat for ", StringComparison.Ordinal) && !b.Markdown.Contains("## Top of the news", StringComparison.Ordinal) && b.Markdown.Contains("## By topic", StringComparison.Ordinal)
                && b.Markdown.Contains("## Sources", StringComparison.Ordinal), "morning news template, empty sections left out: " + b.Markdown);
            Edition after = (await f.User.Client.GetAsync("/v1.0/api/editions/" + e.Edition.Id, token).ConfigureAwait(false)).Json<EditionResponse>().Edition;
            Assert.True(after.LastComposedUtc.HasValue, "last composed recorded");
            (await f.User.Client.PostAsync("/v1.0/api/editions/" + e.Edition.Id + "/compose", null, token).ConfigureAwait(false)).Expect(202, "compose again after the first finished");
            TestResponse busy = (await f.User.Client.PostAsync("/v1.0/api/editions/" + e.Edition.Id + "/compose", null, token).ConfigureAwait(false)).Expect(409, "one at a time");
            Assert.True(busy.Body.Contains("\"briefingId\":\"brf_", StringComparison.Ordinal), "409 names the briefing on the way: " + busy.Body);
            string onTheWay = System.Text.RegularExpressions.Regex.Match(busy.Body, "\"briefingId\":\"(brf_[^\"]+)\"").Groups[1].Value;
            await BriefingWaiter.FinishAsync(f.Server, e.Edition.TenantId, onTheWay, token).ConfigureAwait(false);

            string failing = "---\nname: Fallback Test\n---\n# {{edition.name}}\n\n## Highlights\n<!-- mmn:section source=findings tier=Fyi limit=5 -->\nFAILSECTION please.\n\n## Sources\n<!-- mmn:section source=citations -->\n";
            TemplateDetailResponse tpl = (await f.User.Client.PostAsync("/v1.0/api/briefing-templates", new { content = failing }, token).ConfigureAwait(false)).Expect(201, "template").Json<TemplateDetailResponse>();
            EditionResponse e2 = await CreateEditionAsync(f, "Fallback Edition", false, tpl.Template.Id, token).ConfigureAwait(false);
            Briefing fb = await ComposeNowAsync(f, e2.Edition.Id, token).ConfigureAwait(false);
            Assert.True(fb.Status == BriefingStatusEnum.Ready && fb.ModelFallbacks == 1 && fb.Markdown!.Contains("## Highlights\n\n- **Heat pump rebates expand** [1]", StringComparison.Ordinal), "plain fallback: " + fb.Markdown);

            long before = (await f.User.Client.GetAsync("/v1.0/api/briefings?editionId=" + e.Edition.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Briefing>>().TotalRecords;
            Briefing preview = (await f.User.Client.PostAsync("/v1.0/api/editions/" + e.Edition.Id + "/preview", null, token).ConfigureAwait(false)).Expect(200, "preview").Json<Briefing>();
            Assert.True(preview.Markdown!.StartsWith("# Weekday Heat for ", StringComparison.Ordinal) && !preview.Markdown.Contains("## By topic", StringComparison.Ordinal) && preview.Markdown.Contains("## Dig into next", StringComparison.Ordinal),
                "preview: findings only since the last edition, open suggestions still listed: " + preview.Markdown);
            (await f.User.Client.GetAsync("/v1.0/api/briefings/" + preview.Id, token).ConfigureAwait(false)).Expect(404, "preview not saved");
            Briefing custom = (await f.User.Client.PostAsync("/v1.0/api/editions/" + e.Edition.Id + "/preview", new { templateContent = "# Draft {{edition.name}}\n\n## Next steps\n<!-- mmn:section source=suggestions -->\n" }, token).ConfigureAwait(false))
                .Expect(200, "preview unsaved template").Json<Briefing>();
            Assert.True(custom.Markdown!.StartsWith("# Draft Weekday Heat", StringComparison.Ordinal) && custom.Markdown.Contains("## Next steps", StringComparison.Ordinal), "unsaved template previewed: " + custom.Markdown);
            (await f.User.Client.PostAsync("/v1.0/api/editions/" + e.Edition.Id + "/preview", new { templateContent = "## A\n<!-- mmn:section limit=0 -->" }, token).ConfigureAwait(false)).Expect(400, "invalid unsaved template");
            long afterCount = (await f.User.Client.GetAsync("/v1.0/api/briefings?editionId=" + e.Edition.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Briefing>>().TotalRecords;
            Assert.Equal(before, afterCount, "preview saved nothing");
            (await f.User.Client.DeleteAsync("/v1.0/api/editions/" + e2.Edition.Id, token).ConfigureAwait(false)).Expect(204, "delete edition");
            Assert.True((await f.Server.Context.Database.Briefings.ReadAsync(fb.TenantId, fb.Id, token).ConfigureAwait(false)) != null, "its briefings stay");
        }

        private static async Task FreshResearchAsync(CancellationToken token)
        {
            PipelineFixture f = await PipelineSuite.FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            EditionResponse e = await CreateEditionAsync(f, "Fresh Heat", true, null, token).ConfigureAwait(false);
            Briefing waiting = await ComposeNowAsync(f, e.Edition.Id, token, false).ConfigureAwait(false);
            DateTime now = DateTime.UtcNow;
            Assert.True(waiting.Status == BriefingStatusEnum.Queued && waiting.ResearchDeadlineUtc > now.AddMinutes(30) && waiting.ComposeAfterUtc > now.AddSeconds(10), "put back to wait for research: " + waiting.Status + " " + waiting.ComposeAfterUtc);
            EnumerationResult<Run> runs = (await f.User.Client.GetAsync("/v1.0/api/runs?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Run>>();
            Assert.True(runs.Objects.Count == 1 && runs.Objects[0].Trigger == RunTriggerEnum.Edition && runs.Objects[0].Status == RunStatusEnum.Queued, "fresh research queued");
            await RunWaiter.FinishAsync(f.Server, runs.Objects[0], token).ConfigureAwait(false);

            // The briefing queue is shared with suites running in parallel; another pass may be composing it, so wait for a final status.
            Briefing done = waiting;
            for (int i = 0; i < 200; i++)
            {
                await f.Server.Context.Briefings.ProcessQueuedAsync(DateTime.UtcNow.AddMinutes(1), new[] { waiting.TenantId }, token).ConfigureAwait(false);
                done = (await f.Server.Context.Database.Briefings.ReadAsync(waiting.TenantId, waiting.Id, token).ConfigureAwait(false))!;
                if (done.Status == BriefingStatusEnum.Ready || done.Status == BriefingStatusEnum.Failed) break;
                await Task.Delay(50, token).ConfigureAwait(false);
            }

            string diag = done.Status == BriefingStatusEnum.Ready ? String.Empty : " composeAfter " + done.ComposeAfterUtc?.ToString("o") + " deadline " + done.ResearchDeadlineUtc?.ToString("o") + " now " + DateTime.UtcNow.ToString("o") + " runs " +
                String.Join(",", (await f.User.Client.GetAsync("/v1.0/api/runs?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Run>>().Objects.Select(r => r.Trigger + ":" + r.Status));
            Assert.True(done.Status == BriefingStatusEnum.Ready && done.Markdown!.Contains("Heat pump rebates expand", StringComparison.Ordinal), "composed with the fresh findings: " + done.Status + " " + done.ErrorMessage + diag);
        }

        private static async Task CatalogOwnerNoEditionAsync(CancellationToken token)
        {
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            User owner = await server.Context.Database.CatalogPublications.EnsureOwnerAsync(token).ConfigureAwait(false);
            Assert.True(await server.Context.Database.CatalogPublications.IsOwnerTenantAsync(owner.TenantId, token).ConfigureAwait(false), "the owner tenant is recognized");
            Assert.True(await server.Context.Briefings.EnsureDefaultEditionAsync(owner.TenantId, owner.Id, token).ConfigureAwait(false) == null, "no edition for the catalog owner");
            Assert.True(await server.Context.Database.Editions.CountAsync(new EditionFilter { TenantId = owner.TenantId }, token).ConfigureAwait(false) == 0, "the system workspace has no editions");
        }

        private static async Task EditionScheduleAsync(CancellationToken token)
        {
            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Tenant t = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
            TestUser u = await TestFixtures.CreateUserAsync(admin, t.Id, false, token).ConfigureAwait(false);
            EnumerationResult<Edition> mine = (await u.Client.GetAsync("/v1.0/api/editions", token).ConfigureAwait(false)).Expect(200, "editions").Json<EnumerationResult<Edition>>();
            Assert.True(mine.Objects.Count == 1 && mine.Objects[0].Name == "Morning News", "Morning News seeded for a new user");
            EditionResponse mn = (await u.Client.GetAsync("/v1.0/api/editions/" + mine.Objects[0].Id, token).ConfigureAwait(false)).Json<EditionResponse>();
            Assert.True(mn.Schedules.Count == 1 && mn.Schedules[0].DaysOfWeekMask == 127 && mn.Schedules[0].TimesOfDay.SequenceEqual(new[] { "06:30" }) && mn.Schedules[0].NextRunUtc.HasValue && mn.Topics.Count == 0,
                "daily 06:30 schedule covering all topics");

            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            Schedule s = mn.Schedules[0];
            s.NextRunUtc = DateTime.UtcNow.AddMinutes(-1);
            await server.Context.Database.Schedules.UpdateAsync(s, token).ConfigureAwait(false);
            await server.Context.Scheduling.TickAsync(DateTime.UtcNow, token).ConfigureAwait(false);
            EnumerationResult<Briefing> queued = (await u.Client.GetAsync("/v1.0/api/briefings?editionId=" + mn.Edition.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Briefing>>();
            Assert.True(queued.Objects.Count == 1 && queued.Objects[0].ScheduleId == s.Id && queued.Objects[0].Status == BriefingStatusEnum.Queued, "schedule queued a briefing");
            Schedule next = (await server.Context.Database.Schedules.ReadAsync(t.Id, s.Id, token).ConfigureAwait(false))!;
            Assert.True(next.NextRunUtc > DateTime.UtcNow, "schedule advanced");

            Stopwatch waited = Stopwatch.StartNew();
            while (await server.Context.Database.Briefings.ReadAsync(t.Id, queued.Objects[0].Id, token).ConfigureAwait(false) != null && waited.Elapsed < TimeSpan.FromSeconds(60))
            {
                await server.Context.Briefings.ProcessQueuedAsync(DateTime.UtcNow, new[] { t.Id }, token).ConfigureAwait(false);
                await Task.Delay(50, token).ConfigureAwait(false);
            }

            Assert.True(await server.Context.Database.Briefings.ReadAsync(t.Id, queued.Objects[0].Id, token).ConfigureAwait(false) == null, "an edition with nothing new is not published");
            Edition unchanged = (await server.Context.Database.Editions.ReadAsync(t.Id, mn.Edition.Id, token).ConfigureAwait(false))!;
            Assert.True(!unchanged.LastComposedUtc.HasValue, "the empty edition does not count as composed");

            Schedule created = (await u.Client.PostAsync("/v1.0/api/schedules", new { ownerType = "Edition", ownerId = mn.Edition.Id, intervalType = "EveryNHours", intervalValue = 12 }, token).ConfigureAwait(false))
                .Expect(201, "edition schedule via the schedules API").Json<Schedule>();
            Assert.True(created.OwnerType == ScheduleOwnerTypeEnum.Edition && created.UserId == u.User.Id, "edition schedule owner");
            TestUser other = await TestFixtures.CreateUserAsync(admin, t.Id, false, token).ConfigureAwait(false);
            (await other.Client.PostAsync("/v1.0/api/schedules", new { ownerType = "Edition", ownerId = mn.Edition.Id, intervalType = "Manual" }, token).ConfigureAwait(false)).Expect(404, "not someone else's edition");
            (await other.Client.GetAsync("/v1.0/api/editions/" + mn.Edition.Id, token).ConfigureAwait(false)).Expect(404, "edition private");
        }

        private static async Task PinRegenerateDeleteAsync(CancellationToken token)
        {
            PipelineFixture f = await PipelineSuite.FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            Run run = await PipelineSuite.RunAsync(f, token).ConfigureAwait(false);
            Briefing b = await RunBriefingForAsync(f, run, token).ConfigureAwait(false);
            Briefing pinned = (await f.User.Client.PutAsync("/v1.0/api/briefings/" + b.Id + "/pin", new { pinned = true }, token).ConfigureAwait(false)).Expect(200, "pin").Json<Briefing>();
            Assert.True(pinned.Pinned, "pinned");
            EnumerationResult<Artifact> files = (await f.User.Client.GetAsync("/v1.0/api/artifacts?briefingId=" + b.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Artifact>>();
            Assert.True(files.Objects.Count == 2 && files.Objects.All(a => a.Pinned), "files pinned with the briefing");

            int cap = f.Server.Context.Settings.Storage.MaxPinnedArtifacts;
            try
            {
                f.Server.Context.Settings.Storage.MaxPinnedArtifacts = 1;
                Run second = await PipelineSuite.RunAsync(f, token).ConfigureAwait(false);
                Briefing b2 = await RunBriefingForAsync(f, second, token).ConfigureAwait(false);
                TestResponse over = (await f.User.Client.PutAsync("/v1.0/api/briefings/" + b2.Id + "/pin", new { pinned = true }, token).ConfigureAwait(false)).Expect(429, "pin cap");
                Assert.True(over.Body.Contains("QuotaExceeded", StringComparison.Ordinal), "quota error");
            }
            finally
            {
                f.Server.Context.Settings.Storage.MaxPinnedArtifacts = cap;
            }

            Artifact md = (await f.Server.Context.Database.Artifacts.ReadAsync(b.TenantId, b.MarkdownArtifactId ?? (await f.Server.Context.Database.Briefings.ReadAsync(b.TenantId, b.Id, token).ConfigureAwait(false))!.MarkdownArtifactId!, token).ConfigureAwait(false))!;
            await f.Server.Context.Artifacts.DeleteContentAsync(md, token).ConfigureAwait(false);
            (await f.User.Client.GetAsync("/v1.0/api/briefings/" + b.Id + "/download?format=md", token).ConfigureAwait(false)).Expect(410, "expired file");
            Assert.True((await f.User.Client.GetAsync("/v1.0/api/briefings/" + b.Id, token).ConfigureAwait(false)).Json<BriefingDetailResponse>().FilesExpired, "detail reports expired files");
            (await f.User.Client.PostAsync("/v1.0/api/briefings/" + b.Id + "/regenerate", null, token).ConfigureAwait(false)).Expect(200, "regenerate");
            TestResponse restored = (await f.User.Client.GetAsync("/v1.0/api/briefings/" + b.Id + "/download?format=md", token).ConfigureAwait(false)).Expect(200, "restored");
            Assert.True(restored.Body.StartsWith("# ", StringComparison.Ordinal), "restored Markdown");

            (await f.User.Client.DeleteAsync("/v1.0/api/briefings/" + b.Id, token).ConfigureAwait(false)).Expect(204, "delete");
            (await f.User.Client.GetAsync("/v1.0/api/briefings/" + b.Id, token).ConfigureAwait(false)).Expect(404, "gone");
            Assert.Equal(0, (await f.User.Client.GetAsync("/v1.0/api/artifacts?briefingId=" + b.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Artifact>>().Objects.Count, "files deleted");
        }
    }
}
