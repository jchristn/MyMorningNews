namespace Test.Shared.Suites
{
    using System;
    using System.Collections.Generic;
    using System.Diagnostics;
    using System.Linq;
    using System.Threading;
    using System.Threading.Tasks;
    using MyMorningNews.Core.Enums;
    using MyMorningNews.Core;
    using MyMorningNews.Core.Fetch;
    using MyMorningNews.Core.Helpers;
    using MyMorningNews.Core.Models;
    using MyMorningNews.Core.Requests;
    using MyMorningNews.Core.Responses;
    using MyMorningNews.Core.Search;
    using MyMorningNews.Core.Services;
    using MyMorningNews.Server;
    using Test.Shared.Helpers;
    using Touchstone.Core;

    /// <summary>
    /// Search providers (SearXNG, Tavily, You.com, RSS, Hacker News, arXiv), URL canonicalization, and page fetching,
    /// against the stub server.
    /// </summary>
    public static class SearchSuite
    {
        private const string S = "Search";

        /// <summary>
        /// Build the suite.
        /// </summary>
        /// <returns>Suite.</returns>
        public static TestSuiteDescriptor Create()
        {
            return new TestSuiteDescriptor(S, "Search and fetch", new[]
            {
                Cases.Case(S, "Canonical", "URLs are canonicalized and hashed for de-duplication", CanonicalAsync, "fast"),
                Cases.Case(S, "FeedParser", "RSS and Atom items parse with dates, links, and plain-text summaries", FeedParserAsync, "fast"),
                Cases.Case(S, "Defaults", "New tenants get SearXNG and RSS by default plus Hacker News and arXiv", DefaultsAsync),
                Cases.Case(S, "Searxng", "SearXNG results are de-duplicated, domain-filtered, and dated", SearxngAsync),
                Cases.Case(S, "TransientRetry", "A rate-limited search is retried after Retry-After; a provider that stays down fails after the configured attempts; blocked SearXNG engines fail instead of returning nothing", TransientRetryAsync),
                Cases.Case(S, "KeylessSources", "Hacker News, arXiv, and topic feeds return matching items", KeylessAsync),
                Cases.Case(S, "KeyedSources", "Tavily and You.com use vault keys and report bad keys as errors", KeyedAsync),
                Cases.Case(S, "TopicProviders", "Topics choose providers or fall back to the tenant defaults", TopicProvidersAsync),
                Cases.Case(S, "HostedFormat", "Hosted search answers parse, and links the provider never reported are dropped", HostedFormatAsync, "fast"),
                Cases.Case(S, "HostedProviders", "OpenAI, xAI, Anthropic, and Gemini endpoints search the web, with calls recorded, failures reported, and unsearched answers refused", HostedProvidersAsync),
                Cases.Case(S, "WebSearchRole", "The web search role takes a model or a search provider, rejects what cannot search, and replaces only the general web providers", WebSearchRoleAsync),
                Cases.Case(S, "SharedRole", "A workspace on the operator's shared model follows the default workspace's web search role", SharedRoleAsync),
                Cases.Case(S, "RoleRun", "A research run searches with the assigned model and records it", RoleRunAsync),
                Cases.Case(S, "Fetch", "Pages are fetched and converted; robots, blocks, errors, and types are reported", FetchAsync)
            });
        }

        private static Task CanonicalAsync(CancellationToken token)
        {
            Assert.Equal("https://example.com/a/b?x=1&y=2", UrlCanonicalizer.Canonicalize("HTTPS://Example.COM:443/a/b/?y=2&utm_source=n&x=1&fbclid=z#top"), "canonical form");
            Assert.Equal("http://example.com:8080/", UrlCanonicalizer.Canonicalize("http://example.com:8080"), "root keeps its slash and custom port");
            Assert.True(UrlCanonicalizer.Canonicalize("ftp://example.com/x") == null && UrlCanonicalizer.Canonicalize("not a url") == null, "rejects non-web URLs");
            Assert.Equal(UrlCanonicalizer.Hash("https://www.example.com/story?id=7&utm_medium=x"), UrlCanonicalizer.Hash("http://example.com/story/?id=7"), "hash ignores scheme, www, and tracking");
            Assert.True(UrlCanonicalizer.IsInDomain("https://news.blocked.test/x", "blocked.test") && !UrlCanonicalizer.IsInDomain("https://notblocked.test/x", "blocked.test"), "domain matching");
            return Task.CompletedTask;
        }

        private static Task FeedParserAsync(CancellationToken token)
        {
            string rss = "<rss version=\"2.0\"><channel><item><title>A &amp; B</title><link>https://a.example.com/1</link><description>&lt;p&gt;Hello &lt;b&gt;world&lt;/b&gt;&lt;/p&gt;</description><pubDate>Wed, 18 Nov 2026 08:00:00 GMT</pubDate></item></channel></rss>";
            List<SearchHit> hits = FeedParser.Parse(rss, "Rss");
            Assert.True(hits.Count == 1 && hits[0].Title == "A & B" && hits[0].Snippet == "Hello world" && hits[0].PublishedUtc == new DateTime(2026, 11, 18, 8, 0, 0, DateTimeKind.Utc), "rss item");
            string atom = "<feed xmlns=\"http://www.w3.org/2005/Atom\"><entry><title>T</title><link rel=\"related\" href=\"https://x.example.com/pdf\"/><link rel=\"alternate\" href=\"https://x.example.com/abs\"/><updated>2026-11-17T10:00:00Z</updated></entry></feed>";
            List<SearchHit> entries = FeedParser.Parse(atom, "Atom");
            Assert.True(entries.Count == 1 && entries[0].Url == "https://x.example.com/abs" && entries[0].PublishedUtc.HasValue, "atom alternate link");
            Assert.Equal(0, FeedParser.Parse("<html>not a feed</html", "Rss").Count, "malformed input is empty");
            return Task.CompletedTask;
        }

        private static async Task<TestUser> AdminAsync(CancellationToken token)
        {
            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Tenant t = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
            return await TestFixtures.CreateUserAsync(admin, t.Id, true, token).ConfigureAwait(false);
        }

        private static async Task<SearchProvider> ProviderAsync(TestUser ta, string kind, string? endpoint, string? apiKey, CancellationToken token)
        {
            return (await ta.Client.PostAsync("/v1.0/api/search-providers", new { name = "qa " + kind, kind = kind, endpoint = endpoint, apiKey = apiKey }, token).ConfigureAwait(false))
                .Expect(201, "provider " + kind).Json<SearchProvider>();
        }

        private static async Task DefaultsAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            EnumerationResult<SearchProvider> list = (await ta.Client.GetAsync("/v1.0/api/search-providers", token).ConfigureAwait(false)).Expect(200, "list").Json<EnumerationResult<SearchProvider>>();
            Assert.True(list.Objects.Count == 4, "four providers seeded (" + list.Objects.Count + ")");
            Assert.True(list.Objects.Where(p => p.IsDefault).Select(p => p.Kind).OrderBy(k => k).SequenceEqual(new[] { SearchProviderKindEnum.Searxng, SearchProviderKindEnum.Rss }.OrderBy(k => k)), "SearXNG and RSS are defaults");
            TestUser member = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), list.Objects[0].TenantId, false, token).ConfigureAwait(false);
            (await member.Client.GetAsync("/v1.0/api/search-providers", token).ConfigureAwait(false)).Expect(200, "members read providers");
            (await member.Client.PostAsync("/v1.0/api/search-providers", new { name = "x", kind = "Searxng" }, token).ConfigureAwait(false)).Expect(403, "members cannot add providers");
        }

        private static async Task SearxngAsync(CancellationToken token)
        {
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            SearchProvider p = await ProviderAsync(ta, "Searxng", StubModelServer.Shared.BaseUrl, null, token).ConfigureAwait(false);
            SearchOutcome viaApi = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + p.Id + "/test", new { query = "heat pumps", maxResults = 10 }, token).ConfigureAwait(false))
                .Expect(200, "test").Json<SearchOutcome>();
            Assert.True(viaApi.Success && viaApi.Hits.Count == 3, "duplicate removed (" + viaApi.Hits.Count + ")");
            SearchHit first = viaApi.Hits[0];
            Assert.True(first.CanonicalUrl == "https://www.example.com/story?id=7" && first.PublishedUtc.HasValue && first.Score == 2.5 && first.Rank == 1, "canonical, dated, scored: " + first.CanonicalUrl);
            SearchOutcome filtered = await server.Context.Search.SearchAsync(p, new ResearchSearchRequest { Query = "x", ExcludeDomains = new List<string> { "blocked.test" } }, token).ConfigureAwait(false);
            Assert.True(filtered.Hits.Count == 2 && filtered.Hits.All(h => !h.Url.Contains("blocked", StringComparison.Ordinal)), "excluded domains removed");
            SearchProvider tested = (await ta.Client.GetAsync("/v1.0/api/search-providers/" + p.Id, token).ConfigureAwait(false)).Json<SearchProvider>();
            Assert.True(tested.LastTestOk == true && tested.LastTestedUtc.HasValue, "test recorded");
            SearchProvider down = await ProviderAsync(ta, "Searxng", "http://127.0.0.1:1", null, token).ConfigureAwait(false);
            SearchOutcome failed = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + down.Id + "/test", null, token).ConfigureAwait(false)).Expect(200, "unreachable").Json<SearchOutcome>();
            Assert.True(!failed.Success && failed.Error != null, "failures reported, not thrown");
        }

        private static async Task TransientRetryAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            string q = "retry " + Guid.NewGuid().ToString("N");
            SearchProvider flaky = await ProviderAsync(ta, "Searxng", StubModelServer.Shared.BaseUrl + "/flaky429", null, token).ConfigureAwait(false);
            SearchOutcome ok = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + flaky.Id + "/test", new { query = q, maxResults = 10 }, token).ConfigureAwait(false)).Expect(200, "flaky").Json<SearchOutcome>();
            Assert.True(ok.Success && ok.Hits.Count == 3, "a 429 is retried and the search succeeds (found by the benchmark suite): " + ok.Error);
            SearchProvider down = await ProviderAsync(ta, "Searxng", StubModelServer.Shared.BaseUrl + "/always503", null, token).ConfigureAwait(false);
            SearchOutcome failed = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + down.Id + "/test", new { query = q }, token).ConfigureAwait(false)).Expect(200, "down").Json<SearchOutcome>();
            Assert.True(!failed.Success && failed.Error != null && failed.Error.Contains("after 3 attempts", StringComparison.Ordinal), "gives up after the attempts: " + failed.Error);
            SearchProvider blocked = await ProviderAsync(ta, "Searxng", StubModelServer.Shared.BaseUrl + "/engineblocked", null, token).ConfigureAwait(false);
            SearchOutcome engines = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + blocked.Id + "/test", new { query = q }, token).ConfigureAwait(false)).Expect(200, "engines blocked").Json<SearchOutcome>();
            Assert.True(!engines.Success && engines.Error != null && engines.Error.Contains("brave (too many requests), duckduckgo (CAPTCHA)", StringComparison.Ordinal), "an empty answer from blocked engines is a failure, not nothing found: " + engines.Error);
            SearchProvider none = await ProviderAsync(ta, "Searxng", StubModelServer.Shared.BaseUrl + "/noresults", null, token).ConfigureAwait(false);
            SearchOutcome empty = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + none.Id + "/test", new { query = q }, token).ConfigureAwait(false)).Expect(200, "no results").Json<SearchOutcome>();
            Assert.True(empty.Success && empty.Hits.Count == 0, "a real empty search still succeeds: " + empty.Error);
            Assert.True(HttpSearchSourceBase.IsTransient(429) && HttpSearchSourceBase.IsTransient(503) && !HttpSearchSourceBase.IsTransient(400) && !HttpSearchSourceBase.IsTransient(404), "transient statuses");
        }

        private static async Task KeylessAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            string b = StubModelServer.Shared.BaseUrl;
            SearchProvider hn = await ProviderAsync(ta, "HackerNews", b + "/hn", null, token).ConfigureAwait(false);
            SearchOutcome h = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + hn.Id + "/test", new { query = "agents" }, token).ConfigureAwait(false)).Json<SearchOutcome>();
            Assert.True(h.Success && h.Hits.Count == 2 && h.Hits[1].Url == "https://news.ycombinator.com/item?id=102" && h.Hits[0].Score == 120, "hacker news: " + h.Error);
            SearchProvider ax = await ProviderAsync(ta, "Arxiv", b + "/arxiv", null, token).ConfigureAwait(false);
            SearchOutcome a = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + ax.Id + "/test", new { query = "agents" }, token).ConfigureAwait(false)).Json<SearchOutcome>();
            Assert.True(a.Success && a.Hits.Count == 1 && a.Hits[0].Url == "http://arxiv.org/abs/2611.00001v1" && a.Hits[0].Title == "Agentic Coding Benchmarks", "arxiv: " + a.Error);
            SearchProvider rss = await ProviderAsync(ta, "Rss", null, null, token).ConfigureAwait(false);
            SearchOutcome r = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + rss.Id + "/test", new { query = "heat pump rebates", feedUrls = new[] { b + "/feed.xml", b + "/missing.xml" } }, token).ConfigureAwait(false)).Json<SearchOutcome>();
            Assert.True(r.Success && r.Hits.Count == 1 && r.Hits[0].Url == "https://energy.example.com/rebates" && r.Hits[0].Snippet == "New rebates announced.", "feeds filtered by query; a dead feed is skipped: " + r.Error);
        }

        private static async Task KeyedAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            string b = StubModelServer.Shared.BaseUrl;
            (await ta.Client.PostAsync("/v1.0/api/search-providers", new { name = "no key", kind = "Tavily" }, token).ConfigureAwait(false)).Expect(400, "tavily needs a key");
            (await ta.Client.PostAsync("/v1.0/api/search-providers", new { name = "hosted", kind = "HostedModelWebSearch" }, token).ConfigureAwait(false)).Expect(400, "hosted search lives on model endpoints");
            SearchProvider tav = await ProviderAsync(ta, "Tavily", b + "/tavily/search", "tvly-test-key", token).ConfigureAwait(false);
            Assert.True(!String.IsNullOrEmpty(tav.CredentialId), "key stored in the vault");
            SearchOutcome t = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + tav.Id + "/test", new { query = "agents" }, token).ConfigureAwait(false)).Json<SearchOutcome>();
            Assert.True(t.Success && t.Hits.Count == 2 && t.Hits[0].CanonicalUrl == "https://news.example.com/a", "tavily: " + t.Error);
            SearchProvider bad = await ProviderAsync(ta, "Tavily", b + "/tavily/search", "wrong-key", token).ConfigureAwait(false);
            SearchOutcome denied = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + bad.Id + "/test", null, token).ConfigureAwait(false)).Json<SearchOutcome>();
            Assert.True(!denied.Success && denied.Error != null, "bad key reported");
            SearchProvider you = await ProviderAsync(ta, "YouCom", b + "/you/search", "ydc-test", token).ConfigureAwait(false);
            SearchOutcome y = (await ta.Client.PostAsync("/v1.0/api/search-providers/" + you.Id + "/test", null, token).ConfigureAwait(false)).Json<SearchOutcome>();
            Assert.True(y.Success && y.Hits.Count == 1 && y.Hits[0].Snippet == "From You.", "you.com: " + y.Error);
        }

        private static async Task TopicProvidersAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            Topic topic = (await ta.Client.PostAsync("/v1.0/api/topics", new { name = "Providers topic" }, token).ConfigureAwait(false)).Json<Topic>();
            List<SearchProvider> defaults = (await ta.Client.GetAsync("/v1.0/api/topics/" + topic.Id + "/search-providers", token).ConfigureAwait(false)).Expect(200, "defaults").Json<EnumerationResult<SearchProvider>>().Objects;
            Assert.Equal(2, defaults.Count, "defaults when nothing chosen");
            EnumerationResult<SearchProvider> all = (await ta.Client.GetAsync("/v1.0/api/search-providers", token).ConfigureAwait(false)).Json<EnumerationResult<SearchProvider>>();
            SearchProvider hn = all.Objects.Single(p => p.Kind == SearchProviderKindEnum.HackerNews);
            List<SearchProvider> chosen = (await ta.Client.PutAsync("/v1.0/api/topics/" + topic.Id + "/search-providers", new[] { new { searchProviderId = hn.Id, enabled = true, maxResults = 3 } }, token).ConfigureAwait(false))
                .Expect(200, "choose").Json<List<SearchProvider>>();
            Assert.True(chosen.Count == 1 && chosen[0].Id == hn.Id && chosen[0].MaxResults == 3, "chosen provider with limit");
            (await ta.Client.PutAsync("/v1.0/api/topics/" + topic.Id + "/search-providers", new[] { new { searchProviderId = "spv_nope", enabled = true } }, token).ConfigureAwait(false)).Expect(400, "unknown provider");
            List<SearchProvider> reset = (await ta.Client.PutAsync("/v1.0/api/topics/" + topic.Id + "/search-providers", new object[0], token).ConfigureAwait(false)).Json<List<SearchProvider>>();
            Assert.Equal(2, reset.Count, "empty choice falls back to defaults");
        }

        private static Task HostedFormatAsync(CancellationToken token)
        {
            List<SearchHit> sources = new List<SearchHit> { new SearchHit { Url = "https://a.example.com/1" }, new SearchHit { Url = "https://a.example.com/2", Title = "Two" } };
            string text = "{\"results\":[{\"title\":\"One\",\"url\":\"https://a.example.com/1?utm_source=openai\",\"snippet\":\"s\",\"published\":\"2026-12-01\"},{\"title\":\"Fake\",\"url\":\"https://fake.example.com/\"}]}";
            List<SearchHit> hits = HostedSearchFormat.Parse(text, sources, 10);
            Assert.True(hits.Count == 1 && hits[0].Title == "One" && hits[0].Rank == 1 && hits[0].PublishedUtc == new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), "only reported links are kept");
            Assert.Equal(2, HostedSearchFormat.Parse(text, new List<SearchHit>(), 10).Count, "without reported sources (agent CLIs) the list stands");
            List<SearchHit> cited = HostedSearchFormat.Parse("I found two pages.", sources, 10);
            Assert.True(cited.Count == 1 && cited[0].Title == "Two", "an answer without the JSON falls back to titled citations");
            Assert.Equal(0, HostedSearchFormat.Parse("{\"results\":[]}", new List<SearchHit>(), 10).Count, "nothing found is empty");
            Assert.Equal(0, HostedSearchFormat.Parse("{broken}", new List<SearchHit>(), 10).Count, "broken JSON is empty");
            Assert.True(WebSearchSupport.Supports(ModelProviderEnum.Codex) && WebSearchSupport.Supports(ModelProviderEnum.ClaudeCode) && !WebSearchSupport.Supports(ModelProviderEnum.Ollama) && !WebSearchSupport.Supports(ModelProviderEnum.Mux), "capabilities");
            return Task.CompletedTask;
        }

        private static async Task<ModelEndpoint> HostedEndpointAsync(TestUser ta, string provider, string path, CancellationToken token)
        {
            VaultCredentialResponse key = (await ta.Client.PostAsync("/v1.0/api/vault/credentials", new { name = "hosted " + Guid.NewGuid().ToString("N"), secret = "sk-stub-hosted" }, token).ConfigureAwait(false))
                .Expect(201, "credential").Json<VaultCredentialResponse>();
            return (await ta.Client.PostAsync("/v1.0/api/model-endpoints", new
            {
                name = "hosted " + provider + " " + Guid.NewGuid().ToString("N").Substring(0, 8), provider = provider, endpoint = StubModelServer.Shared.BaseUrl + path, model = "stub-hosted", supportsChat = true, credentialId = key.Id,
                inputCostPerMTok = 1.0, outputCostPerMTok = 2.0
            }, token).ConfigureAwait(false)).Expect(201, "endpoint " + provider).Json<ModelEndpoint>();
        }

        private static async Task<SearchOutcome> TestRoleAsync(TestUser ta, CancellationToken token)
        {
            return (await ta.Client.PostAsync("/v1.0/api/web-search/test", new { query = "heat pump rebates", maxResults = 5 }, token).ConfigureAwait(false)).Expect(200, "role test").Json<SearchOutcome>();
        }

        private static async Task HostedProvidersAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            string b = StubModelServer.Shared.BaseUrl;
            foreach (string provider in new[] { "OpenAi", "XAi", "Anthropic", "Gemini" })
            {
                ModelEndpoint e = await HostedEndpointAsync(ta, provider, "/hosted/" + provider + "/v1", token).ConfigureAwait(false);
                Assert.True(e.SupportsWebSearch, provider + " reports web search");
                await ta.Client.PutAsync("/v1.0/api/model-assignments", new { task = "WebSearch", modelEndpointId = e.Id, reasoningEffort = "Low" }, token).ConfigureAwait(false);
                SearchOutcome o = await TestRoleAsync(ta, token).ConfigureAwait(false);
                Assert.True(o.Success && o.ProviderId == e.Id && o.Kind == "HostedModelWebSearch" && o.ProviderName == e.Name, provider + " searched: " + o.Error);
                Assert.True(o.Hits.Count == 2 && o.Hits[0].CanonicalUrl == b + "/news/a.html" && o.Hits[0].Title == "Rebates expand" && o.Hits[0].PublishedUtc.HasValue && o.Hits[1].Url == b + "/news/b.html" && o.Hits[1].Title.Length > 0,
                    provider + " hits: " + String.Join(" ", o.Hits.Select(h => h.Url)));
                LlmCall call = (await server.Context.Database.LlmCalls.EnumerateAsync(new LlmCallFilter { TenantId = ta.User.TenantId, PageSize = 100 }, token).ConfigureAwait(false)).Objects.First(c => c.ModelEndpointId == e.Id);
                Assert.True(call.Task == ModelTaskEnum.WebSearch && call.Success && call.InputTokens > 0 && call.OutputTokens > 0 && call.EstimatedCostUsd > 0 && call.ToolNames.Contains("web_search") && call.IsDryRun, provider + " call recorded");
                string sent = StubModelServer.Shared.Requests.Last(r => r.Contains("heat pump rebates", StringComparison.Ordinal) && r.Contains("web search step", StringComparison.Ordinal));
                Assert.True(sent.Contains(provider == "Gemini" ? "google_search" : "\"web_search", StringComparison.Ordinal), provider + " request offers the hosted tool");
                if (provider == "Anthropic") Assert.True(!sent.Contains("tool_choice", StringComparison.Ordinal) && !sent.Contains("temperature", StringComparison.Ordinal) && sent.Contains("\"effort\":\"low\"", StringComparison.Ordinal), "Anthropic rules");
                if (provider == "OpenAi") Assert.True(sent.Contains("web_search_call.action.sources", StringComparison.Ordinal) && sent.Contains("\"tool_choice\":\"required\"", StringComparison.Ordinal), "OpenAI must search and report sources");
            }

            ModelEndpoint memory = await HostedEndpointAsync(ta, "OpenAi", "/hostedmemory/v1", token).ConfigureAwait(false);
            await ta.Client.PutAsync("/v1.0/api/model-assignments", new { task = "WebSearch", modelEndpointId = memory.Id }, token).ConfigureAwait(false);
            SearchOutcome unsearched = await TestRoleAsync(ta, token).ConfigureAwait(false);
            Assert.True(!unsearched.Success && unsearched.Error!.Contains("without searching", StringComparison.Ordinal), "an answer from memory is a failure: " + unsearched.Error);
            foreach (string status in new[] { "503", "400" })
            {
                ModelEndpoint broken = await HostedEndpointAsync(ta, status == "503" ? "Anthropic" : "OpenAi", "/hosted" + status + "/v1", token).ConfigureAwait(false);
                await ta.Client.PutAsync("/v1.0/api/model-assignments", new { task = "WebSearch", modelEndpointId = broken.Id }, token).ConfigureAwait(false);
                SearchOutcome failed = await TestRoleAsync(ta, token).ConfigureAwait(false);
                Assert.True(!failed.Success && failed.Error!.Contains(status, StringComparison.Ordinal), status + " is reported: " + failed.Error);
                LlmCall call = (await server.Context.Database.LlmCalls.EnumerateAsync(new LlmCallFilter { TenantId = ta.User.TenantId, PageSize = 100 }, token).ConfigureAwait(false)).Objects.First(c => c.ModelEndpointId == broken.Id);
                Assert.Equal(status == "503" ? server.Context.SettingsService.Current.Pipeline.ModelCallAttempts : 1, call.Attempts, status + " attempts");
            }
        }

        private static async Task WebSearchRoleAsync(CancellationToken token)
        {
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            string tenant = ta.User.TenantId;
            List<SearchProvider> all = (await ta.Client.GetAsync("/v1.0/api/search-providers", token).ConfigureAwait(false)).Json<EnumerationResult<SearchProvider>>().Objects;
            SearchProvider searxng = all.Single(p => p.Kind == SearchProviderKindEnum.Searxng);
            SearchProvider feeds = all.Single(p => p.Kind == SearchProviderKindEnum.Rss);
            SearchProvider hn = all.Single(p => p.Kind == SearchProviderKindEnum.HackerNews);
            ModelEndpoint hosted = await HostedEndpointAsync(ta, "OpenAi", "/hosted/v1", token).ConfigureAwait(false);
            ModelEndpoint plain = (await ta.Client.PostAsync("/v1.0/api/model-endpoints", new { name = "no search", provider = "OpenAiCompatible", endpoint = StubModelServer.Shared.BaseUrl, model = "stub-chat", supportsChat = true }, token).ConfigureAwait(false)).Expect(201, "plain").Json<ModelEndpoint>();
            Assert.True(!plain.SupportsWebSearch, "an OpenAI-compatible endpoint has no web search");

            const string url = "/v1.0/api/model-assignments";
            (await ta.Client.PutAsync(url, new { task = "WebSearch", modelEndpointId = plain.Id }, token).ConfigureAwait(false)).Expect(400, "a model that cannot search");
            (await ta.Client.PutAsync(url, new { task = "WebSearch", searchProviderId = feeds.Id }, token).ConfigureAwait(false)).Expect(400, "feeds do not search the web");
            (await ta.Client.PutAsync(url, new { task = "WebSearch", searchProviderId = searxng.Id, modelEndpointId = hosted.Id }, token).ConfigureAwait(false)).Expect(400, "one target");
            (await ta.Client.PutAsync(url, new { task = "WebSearch" }, token).ConfigureAwait(false)).Expect(400, "some target");
            (await ta.Client.PutAsync(url, new { task = "Scoring", searchProviderId = searxng.Id }, token).ConfigureAwait(false)).Expect(400, "only web search takes a search provider");
            (await ta.Client.PutAsync(url, new { task = "WebSearch", searchProviderId = "spv_nope" }, token).ConfigureAwait(false)).Expect(400, "unknown provider");

            Topic topic = (await ta.Client.PostAsync("/v1.0/api/topics", new { name = "Role topic" }, token).ConfigureAwait(false)).Json<Topic>();
            List<SearchProvider> before = await server.Context.Search.SearchersAsync(tenant, topic.Id, ta.User.Id, token).ConfigureAwait(false);
            Assert.True(before.Any(p => p.Id == searxng.Id), "unassigned, the default providers search");

            ModelAssignment role = (await ta.Client.PutAsync(url, new { task = "WebSearch", modelEndpointId = hosted.Id, reasoningEffort = "Low" }, token).ConfigureAwait(false)).Expect(201, "assign a model").Json<ModelAssignment>();
            List<SearchProvider> used = await server.Context.Search.SearchersAsync(tenant, topic.Id, ta.User.Id, token).ConfigureAwait(false);
            Assert.True(used.Count == 2 && used[0].Id == hosted.Id && used[1].Id == feeds.Id, "the model replaces SearXNG and feeds stay");

            SearchProvider tavily = await ProviderAsync(ta, "Tavily", StubModelServer.Shared.BaseUrl + "/tavily/search", "tvly-test-key", token).ConfigureAwait(false);
            role = (await ta.Client.PutAsync(url, new { task = "WebSearch", searchProviderId = tavily.Id }, token).ConfigureAwait(false)).Expect(200, "assign a search API").Json<ModelAssignment>();
            Assert.True(role.SearchProviderId == tavily.Id && role.ModelEndpointId == null && role.ReasoningEffort == null, "the target is swapped, not added");
            SearchOutcome viaTavily = await TestRoleAsync(ta, token).ConfigureAwait(false);
            Assert.True(viaTavily.Success && viaTavily.ProviderId == tavily.Id, "the role test uses Tavily: " + viaTavily.Error);

            (await ta.Client.PutAsync("/v1.0/api/topics/" + topic.Id + "/search-providers", new[] { new { searchProviderId = hn.Id, enabled = true } }, token).ConfigureAwait(false)).Expect(200, "topic choice");
            used = await server.Context.Search.SearchersAsync(tenant, topic.Id, ta.User.Id, token).ConfigureAwait(false);
            Assert.True(used.Count == 1 && used[0].Id == hn.Id, "providers a topic chose beat the workspace role");
            ModelAssignment own = (await ta.Client.PutAsync(url, new { task = "WebSearch", topicId = topic.Id, modelEndpointId = hosted.Id }, token).ConfigureAwait(false)).Expect(201, "topic role").Json<ModelAssignment>();
            used = await server.Context.Search.SearchersAsync(tenant, topic.Id, ta.User.Id, token).ConfigureAwait(false);
            Assert.True(used.Count == 2 && used[0].Id == hosted.Id && used[1].Id == hn.Id, "the topic's own role comes first");
            (await ta.Client.PutAsync(url, new { task = "WebSearch", modelEndpointId = hosted.Id }, token).ConfigureAwait(false)).Expect(200, "back to the model");
            SetupStatusResponse setup = (await ta.Client.PostAsync("/v1.0/api/setup/verify?check=Search", null, token).ConfigureAwait(false)).Expect(200, "verify search").Json<SetupStatusResponse>();
            SetupCheck check = setup.Checks.Single(c => c.Kind == SetupCheckKindEnum.Search);
            Assert.True(check.State == SetupCheckStateEnum.Ready && check.ResourceId == hosted.Id, "setup tests the model that serves the role: " + check.State + " " + check.Message);
            (await ta.Client.DeleteAsync(url + "/" + own.Id, token).ConfigureAwait(false)).Expect(204, "remove topic role");

            (await ta.Client.DeleteAsync(url + "/" + role.Id, token).ConfigureAwait(false)).Expect(204, "the workspace role can be cleared");
            used = await server.Context.Search.SearchersAsync(tenant, null, null, token).ConfigureAwait(false);
            Assert.True(used.Any(p => p.Id == searxng.Id) && used.All(p => p.Id != tavily.Id), "cleared, the defaults are back");

            (await ta.Client.PutAsync(url, new { task = "WebSearch", searchProviderId = tavily.Id }, token).ConfigureAwait(false)).Expect(201, "assign again");
            (await ta.Client.DeleteAsync("/v1.0/api/search-providers/" + tavily.Id, token).ConfigureAwait(false)).Expect(204, "delete the provider");
            List<ModelAssignment> left = (await ta.Client.GetAsync(url + "?task=WebSearch", token).ConfigureAwait(false)).Json<EnumerationResult<ModelAssignment>>().Objects;
            Assert.Equal(0, left.Count, "deleting the provider clears the role");
            TestUser member = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), tenant, false, token).ConfigureAwait(false);
            (await member.Client.PutAsync(url, new { task = "WebSearch", modelEndpointId = hosted.Id }, token).ConfigureAwait(false)).Expect(403, "members cannot assign roles");
        }

        private static async Task SharedRoleAsync(CancellationToken token)
        {
            if (VaultService.PlatformKeyConfigured()) return;
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            TestUser ta = await AdminAsync(token).ConfigureAwait(false);
            TestUser operatorUser = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), Constants.DefaultTenantId, true, token).ConfigureAwait(false);
            ModelEndpoint own = (await ta.Client.GetAsync("/v1.0/api/model-endpoints?pageSize=100", token).ConfigureAwait(false)).Json<EnumerationResult<ModelEndpoint>>().Objects.First(e => e.Provider == ModelProviderEnum.Anthropic);
            own.CredentialId = VaultService.PlatformAnthropicCredentialId;
            await server.Context.Database.ModelEndpoints.UpdateAsync(own, token).ConfigureAwait(false);
            ModelEndpoint hosted = await HostedEndpointAsync(operatorUser, "OpenAi", "/hosted/v1", token).ConfigureAwait(false);
            ModelAssignment role = (await operatorUser.Client.PutAsync("/v1.0/api/model-assignments", new { task = "WebSearch", modelEndpointId = hosted.Id }, token).ConfigureAwait(false)).Expect(201, "operator role").Json<ModelAssignment>();
            try
            {
                List<SearchProvider> used = await server.Context.Search.SearchersAsync(ta.User.TenantId, null, null, token).ConfigureAwait(false);
                Assert.True(used.All(p => p.Id != hosted.Id), "an unverified shared model is not used");
                hosted.LastValidationSucceeded = true;
                await server.Context.Database.ModelEndpoints.UpdateAsync(hosted, token).ConfigureAwait(false);
                used = await server.Context.Search.SearchersAsync(ta.User.TenantId, null, null, token).ConfigureAwait(false);
                Assert.Equal(hosted.Id, used[0].Id, "a verified one is");
                SearchOutcome o = await TestRoleAsync(ta, token).ConfigureAwait(false);
                Assert.True(o.Success && o.ProviderId == hosted.Id, "it searches: " + o.Error);
                LlmCall call = (await server.Context.Database.LlmCalls.EnumerateAsync(new LlmCallFilter { TenantId = ta.User.TenantId, PageSize = 10 }, token).ConfigureAwait(false)).Objects.First();
                Assert.True(call.Task == ModelTaskEnum.WebSearch && call.ModelEndpointId == hosted.Id, "the call is recorded under the workspace that searched");

                own.CredentialId = null;
                await server.Context.Database.ModelEndpoints.UpdateAsync(own, token).ConfigureAwait(false);
                used = await server.Context.Search.SearchersAsync(ta.User.TenantId, null, null, token).ConfigureAwait(false);
                Assert.True(used.All(p => p.Id != hosted.Id), "a workspace on its own model keeps its own search");
            }
            finally
            {
                await server.Context.Database.ModelAssignments.DeleteAsync(Constants.DefaultTenantId, role.Id, token).ConfigureAwait(false);
                await server.Context.Database.ModelEndpoints.DeleteAsync(Constants.DefaultTenantId, hosted.Id, token).ConfigureAwait(false);
            }
        }

        private static async Task RoleRunAsync(CancellationToken token)
        {
            PipelineFixture f = await PipelineSuite.FixtureAsync("Track residential heat pump rebates and the rules that govern them.", "/always503", token).ConfigureAwait(false);
            (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id + "/search-providers", new object[0], token).ConfigureAwait(false)).Expect(200, "no topic choice");
            ModelEndpoint hosted = await HostedEndpointAsync(f.User, "OpenAi", "/hosted/v1", token).ConfigureAwait(false);
            (await f.User.Client.PutAsync("/v1.0/api/model-assignments", new { task = "WebSearch", modelEndpointId = hosted.Id, reasoningEffort = "Low" }, token).ConfigureAwait(false)).Expect(201, "assign");
            Run run = await PipelineSuite.RunAsync(f, token).ConfigureAwait(false);
            Assert.True(run.Status == RunStatusEnum.Completed && run.NewFindingCount > 0, "the run finds something: " + run.Status + " " + run.ErrorMessage);
            List<SearchQuery> queries = (await f.Server.Context.Database.SearchQueries.EnumerateAsync(new SearchQueryFilter { TenantId = f.Topic.TenantId, RunId = run.Id, PageSize = 100 }, token).ConfigureAwait(false)).Objects;
            Assert.True(queries.Count > 0 && queries.All(q => q.Succeeded && q.Provider == "HostedModelWebSearch" && q.SearchProviderId == hosted.Id), "every query went to the model");
            List<LlmCall> calls = (await f.Server.Context.Database.LlmCalls.EnumerateAsync(new LlmCallFilter { TenantId = f.Topic.TenantId, RunId = run.Id, PageSize = 100 }, token).ConfigureAwait(false)).Objects.Where(c => c.Task == ModelTaskEnum.WebSearch).ToList();
            Assert.True(calls.Count == queries.Count && calls.All(c => c.RunStageId != null && c.TopicId == f.Topic.Id && c.UserId == f.Topic.UserId), "and is charged to the run's search stage");

            ModelEndpoint broken = await HostedEndpointAsync(f.User, "OpenAi", "/hosted400/v1", token).ConfigureAwait(false);
            (await f.User.Client.PutAsync("/v1.0/api/model-assignments", new { task = "WebSearch", modelEndpointId = broken.Id }, token).ConfigureAwait(false)).Expect(200, "reassign");
            Run failed = await PipelineSuite.RunAsync(f, token).ConfigureAwait(false);
            Assert.True(failed.Status == RunStatusEnum.Failed && failed.ErrorMessage!.Contains("web search is not supported", StringComparison.Ordinal), "a failed search names the reason: " + failed.ErrorMessage);
        }

        private static async Task FetchAsync(CancellationToken token)
        {
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            int delay = server.Context.SettingsService.Current.Search.PerDomainDelayMs;
            server.Context.SettingsService.Current.Search.PerDomainDelayMs = 0;
            try
            {
                string b = StubModelServer.Shared.BaseUrl;
                TestUser ta = await AdminAsync(token).ConfigureAwait(false);
                FetchResult page = (await ta.Client.PostAsync("/v1.0/api/fetch/test", new { url = b + "/news/rebates.html?utm_source=x" }, token).ConfigureAwait(false)).Expect(200, "fetch").Json<FetchResult>();
                Assert.True(page.Disposition == FetchDispositionEnum.Fetched && page.Title == "Heat pump rebates expand" && page.StatusCode == 200, "fetched: " + page.Disposition + " " + page.Error);
                Assert.True(page.Text != null && page.Text.Contains("new rebates", StringComparison.Ordinal) && page.Text.Contains("Applications open", StringComparison.Ordinal) && !page.Text.Contains("<p>", StringComparison.Ordinal) && !page.Text.Contains("Menu", StringComparison.Ordinal), "converted to text without navigation: " + page.Text);
                Assert.True(page.CanonicalUrl == b + "/news/rebates.html" && page.ContentHash != null && page.ContentHash.Length == 64, "canonical and hashed");

                FetchService fetch = server.Context.Fetch;
                Assert.Equal(FetchDispositionEnum.RobotsDenied, (await fetch.FetchAsync(b + "/private/secret", null, token).ConfigureAwait(false)).Disposition, "robots disallow");
                Assert.Equal(FetchDispositionEnum.Fetched, (await fetch.FetchAsync(b + "/private/open/page", null, token).ConfigureAwait(false)).Disposition, "longer allow wins");
                FetchResult missing = await fetch.FetchAsync(b + "/missing/page", null, token).ConfigureAwait(false);
                Assert.True(missing.Disposition == FetchDispositionEnum.HttpError && missing.StatusCode == 404, "http errors reported: " + missing.Disposition);
                Assert.Equal(FetchDispositionEnum.Unsupported, (await fetch.FetchAsync(b + "/file.bin", null, token).ConfigureAwait(false)).Disposition, "binary is unsupported");
                Assert.Equal(FetchDispositionEnum.Blocked, (await fetch.FetchAsync("https://news.blocked.test/a", new[] { "blocked.test" }, token).ConfigureAwait(false)).Disposition, "blocked domain");
                Assert.Equal(FetchDispositionEnum.Unsupported, (await fetch.FetchAsync("mailto:x@example.com", null, token).ConfigureAwait(false)).Disposition, "not a web URL");

                MyMorningNews.Core.Settings.ServerSettings own = new MyMorningNews.Core.Settings.ServerSettings();
                own.Search.PerDomainDelayMs = 400;
                using (FetchService spaced = new FetchService(own, server.Context.Logging))
                {
                    await spaced.FetchAsync(b + "/a.html", null, token).ConfigureAwait(false);
                    Stopwatch sw = Stopwatch.StartNew();
                    await spaced.FetchAsync(b + "/b.html", null, token).ConfigureAwait(false);
                    Assert.True(sw.ElapsedMilliseconds >= 300, "per-domain delay respected (" + sw.ElapsedMilliseconds + " ms)");
                }
            }
            finally
            {
                server.Context.SettingsService.Current.Search.PerDomainDelayMs = delay;
            }
        }
    }
}
