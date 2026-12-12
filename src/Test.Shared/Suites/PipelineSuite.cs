namespace Test.Shared.Suites
{
    using System;
    using System.Collections.Generic;
    using System.IO;
    using System.Linq;
    using System.Net.Http;
    using System.Threading;
    using System.Threading.Tasks;
    using MyMorningNews.Core.Enums;
    using MyMorningNews.Core.Models;
    using MyMorningNews.Core.Pipeline;
    using MyMorningNews.Core.Requests;
    using MyMorningNews.Core.Responses;
    using MyMorningNews.Server;
    using Test.Shared.Helpers;
    using Touchstone.Core;

    /// <summary>
    /// The research pipeline end to end against the stub model and web server, plus the ranking and evidence helpers.
    /// </summary>
    public static class PipelineSuite
    {
        private const string S = "Pipeline";

        /// <summary>
        /// Build the suite.
        /// </summary>
        /// <returns>Suite.</returns>
        public static TestSuiteDescriptor Create()
        {
            return new TestSuiteDescriptor(S, "Research pipeline", new[]
            {
                Cases.Case(S, "QuoteVerifier", "Quotes are verified verbatim with offsets, ignoring case, spacing, and typography", QuoteAsync, "fast"),
                Cases.Case(S, "Ranker", "Recency, novelty, source, composite, and tiers follow the plan", RankerAsync, "fast"),
                Cases.Case(S, "FullRun", "A run searches, filters, fetches, extracts verified findings, scores, synthesizes, predicts, suggests, and reviews", FullRunAsync),
                Cases.Case(S, "RunCosts", "Each stage records its model calls, tokens, and cost; stages add up to the run; the cost report breaks it down by stage, model, and task", RunCostsAsync),
                Cases.Case(S, "SecondRunDedupe", "A later run skips seen pages and marks a repeated finding as a duplicate", SecondRunAsync),
                Cases.Case(S, "LargeHistory", "With more than 1,000 later fetched results and findings, an old page is still skipped as seen and an old finding still catches its duplicate", LargeHistoryAsync),
                Cases.Case(S, "SeenOnlyAfterFinishedRuns", "Pages fetched by a dry run or a failed run are not skipped as seen by the next run", SeenOnlyAfterFinishedRunsAsync),
                Cases.Case(S, "Failures", "A critical failure fails the run; an optional failure leaves it partially succeeded", FailuresAsync),
                Cases.Case(S, "ResearchApi", "Findings, evidence, predictions, suggestions, and run details are served, private, and deleted with their topic", ApiAsync),
                Cases.Case(S, "AgenticSearch", "A topic with agentic search lets the model search and read with tools, logs each call, and extracts from its picks", AgenticAsync),
                Cases.Case(S, "McpRegistry", "MCP servers are registered, tested, and discovered; tools are toggled and callable; secrets come from the vault", McpRegistryAsync),
                Cases.Case(S, "RetryFromStage", "A partially failed run is retried from the failed stage on the same run; earlier stages start a new run", RetryAsync),
                Cases.Case(S, "RunEvents", "The run event stream replays the current state, follows a live run stage by stage, and ends with done", RunEventsAsync),
                Cases.Case(S, "UserDelete", "Deleting a user removes their topics with all research, editions with schedules, briefings, and feedback", UserDeleteAsync)
            });
        }

        private static Task QuoteAsync(CancellationToken token)
        {
            string source = "Intro.\n\nThe state  announced “new rebates” for heat pumps on Tuesday.\n\nApplications open in **January**.";
            VerifiedQuote v = QuoteVerifier.Verify(source, "the state announced \"new rebates\" for heat pumps on tuesday.");
            Assert.True(v.Found && source.Substring(v.Start, v.End - v.Start) == v.Text && v.Text.StartsWith("The state", StringComparison.Ordinal) && v.Context.Contains("rebates", StringComparison.Ordinal), "found with offsets: " + v.Text);
            Assert.True(QuoteVerifier.Verify(source, "Applications open in January").Found, "markdown emphasis ignored");
            Assert.True(!QuoteVerifier.Verify(source, "The state announced new tax credits").Found, "different text not found");
            Assert.True(!QuoteVerifier.Verify(source, "Tuesday").Found, "too short to count");
            Assert.Equal(QuoteVerifier.Hash("New  Rebates for heat pumps"), QuoteVerifier.Hash("new rebates for heat pumps"), "hash normalized");
            return Task.CompletedTask;
        }

        private static Task RankerAsync(CancellationToken token)
        {
            DateTime now = new DateTime(2026, 11, 19, 12, 0, 0, DateTimeKind.Utc);
            Assert.Equal(100.0, Ranker.Recency(now, now, 72), "now is 100");
            Assert.Equal(50.0, Ranker.Recency(now.AddHours(-72), now, 72), "one half-life is 50");
            Assert.Equal(50.0, Ranker.Recency(null, now, 72), "unknown is neutral");
            Assert.Equal(10.0, Ranker.Novelty(0.9, 100), "novelty counts fully at preference 100");
            Assert.Equal(50.0, Ranker.Novelty(0.9, 0), "novelty ignored at preference 0");
            Assert.Equal(70.0, Ranker.Source(null, 0, true, false), "preferred domain bonus");
            Assert.Equal(0.0, Ranker.Source(90, 10, true, true), "blocked is zero");
            Assert.Equal(76.67, Ranker.Source(90, 10, false, false), "bayesian average toward 50");
            Assert.Equal(80.0, Ranker.Composite(80, 80, 80, 80, 80, 0.45, 0.2, 0.15, 0.1, 0.1), "uniform components");
            Assert.Equal(90.0, Ranker.Composite(90, 0, 0, 0, 0, 1, 0, 0, 0, 0), "single weight");
            double weak = Ranker.Composite(19, 50, 100, 50, 50, 0.45, 0.2, 0.15, 0.1, 0.1);
            Assert.True(weak >= 40 && Ranker.Gate(weak, 19, 35) < 40, "the gate stops a weak model score being carried over the threshold (" + weak + " to " + Ranker.Gate(weak, 19, 35) + ")");
            Assert.Equal(weak, Ranker.Gate(weak, 19, 0), "gate off");
            Assert.Equal(72.5, Ranker.Gate(72.5, 60, 50), "unchanged at or above the gate");
            Assert.True(Ranker.Gate(30, 45, 50) == 30, "the gate never raises a score");
            Assert.True(Ranker.Tier(85, 40) == FindingTierEnum.MustRead && Ranker.Tier(65, 40) == FindingTierEnum.WorthALook && Ranker.Tier(45, 40) == FindingTierEnum.Fyi && Ranker.Tier(45, 50) == FindingTierEnum.BelowThreshold, "tiers");
            return Task.CompletedTask;
        }

        /// <summary>
        /// A tenant with a tenant administrator, the stub research model for every task, a stub search provider, and an active topic.
        /// </summary>
        /// <param name="brief">Topic brief.</param>
        /// <param name="searchPath">Stub search path (/pipeline or /pipeline2).</param>
        /// <param name="token">Cancellation token.</param>
        /// <returns>Fixture.</returns>
        internal static async Task<PipelineFixture> FixtureAsync(string brief, string searchPath, CancellationToken token)
        {
            MyMorningNewsServer server = await SharedTestServer.GetServerAsync(token).ConfigureAwait(false);
            server.Context.SettingsService.Current.Search.PerDomainDelayMs = 0;
            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Tenant t = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
            TestUser ta = await TestFixtures.CreateUserAsync(admin, t.Id, true, token).ConfigureAwait(false);
            ModelEndpoint e = (await ta.Client.PostAsync("/v1.0/api/model-endpoints", new
            {
                name = "stub research", provider = "OpenAiCompatible", endpoint = StubModelServer.Shared.BaseUrl, model = "stub-research", supportsChat = true,
                supportsEmbeddings = true, embeddingModel = "stub-embed-8", inputCostPerMTok = 1.0, outputCostPerMTok = 2.0
            }, token).ConfigureAwait(false)).Expect(201, "endpoint").Json<ModelEndpoint>();
            foreach (ModelTaskEnum task in Enum.GetValues<ModelTaskEnum>().Where(t => t != ModelTaskEnum.WebSearch))
                (await ta.Client.PutAsync("/v1.0/api/model-assignments", new { task = task.ToString(), modelEndpointId = e.Id }, token).ConfigureAwait(false)).Expect(200, "assign " + task);
            SearchProvider sp = (await ta.Client.PostAsync("/v1.0/api/search-providers", new { name = "pipeline searx", kind = "Searxng", endpoint = StubModelServer.Shared.BaseUrl + searchPath }, token).ConfigureAwait(false))
                .Expect(201, "provider").Json<SearchProvider>();
            Topic topic = (await ta.Client.PostAsync("/v1.0/api/topics", new { name = "Heat pumps " + Guid.NewGuid().ToString("N").Substring(0, 6), brief = brief, status = "Active", noveltyPreference = 50 }, token).ConfigureAwait(false))
                .Expect(201, "topic").Json<Topic>();
            await ta.Client.PostAsync("/v1.0/api/topics/" + topic.Id + "/dimensions", new { name = "Rebates", weight = "High" }, token).ConfigureAwait(false);
            await ta.Client.PostAsync("/v1.0/api/topics/" + topic.Id + "/constraints", new { kind = "BlockedDomain", value = "blocked.test" }, token).ConfigureAwait(false);
            (await ta.Client.PutAsync("/v1.0/api/topics/" + topic.Id + "/search-providers", new[] { new { searchProviderId = sp.Id, enabled = true } }, token).ConfigureAwait(false)).Expect(200, "providers");
            return new PipelineFixture { Server = server, User = ta, Topic = topic, Provider = sp };
        }

        /// <summary>
        /// Run the fixture topic now and execute the queue until the run finishes.
        /// </summary>
        /// <param name="f">Fixture.</param>
        /// <param name="token">Cancellation token.</param>
        /// <returns>Finished run.</returns>
        internal static async Task<Run> RunAsync(PipelineFixture f, CancellationToken token)
        {
            Run queued = (await f.User.Client.PostAsync("/v1.0/api/topics/" + f.Topic.Id + "/run", null, token).ConfigureAwait(false)).Expect(202, "run now").Json<Run>();
            return await RunWaiter.FinishAsync(f.Server, queued, token).ConfigureAwait(false);
        }

        private static async Task RunCostsAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates and the rules that govern them.", "/pipeline", token).ConfigureAwait(false);
            Run run = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(run.Status == RunStatusEnum.Completed && run.EstimatedCostUsd > 0 && run.LlmCallCount > 0 && run.UnpricedCallCount == 0, "a priced run: " + run.Status + " " + run.EstimatedCostUsd + " " + run.LlmCallCount);

            List<RunStage> stages = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Expect(200, "stages").Json<EnumerationResult<RunStage>>().Objects;
            Assert.Equal(run.LlmCallCount, stages.Sum(s => s.LlmCallCount), "every call belongs to a stage");
            Assert.Equal(run.EstimatedCostUsd, stages.Sum(s => s.EstimatedCostUsd ?? 0), "stage costs add up to the run");
            Assert.Equal(run.InputTokens, stages.Sum(s => s.InputTokens), "stage tokens add up to the run");
            RunStage extract = stages.Single(s => s.Stage == "Extract");
            Assert.True(extract.LlmCallCount > 0 && extract.EstimatedCostUsd > 0, "extraction made priced calls");
            Assert.True(stages.Single(s => s.Stage == "Search").EstimatedCostUsd == null && stages.Single(s => s.Stage == "Search").LlmCallCount == 0, "a stage without model calls has no cost");

            RunCostReport report = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/costs", token).ConfigureAwait(false)).Expect(200, "cost report").Json<RunCostReport>();
            Assert.True(report.Currency == "USD" && report.Totals.EstimatedCostUsd == run.EstimatedCostUsd && report.Totals.LlmCallCount == run.LlmCallCount && report.Unattributed == null, "report totals match the run");
            Assert.True(report.Stages.Count == stages.Count && report.Stages.Sum(s => s.EstimatedCostUsd ?? 0) == report.Totals.EstimatedCostUsd, "report stages add up");
            Assert.True(Math.Abs(report.Stages.Sum(s => s.ShareOfCost ?? 0) - 1.0) < 0.01, "stage shares add to one");
            Assert.True(report.Totals.InputCostUsd > 0 && report.Totals.OutputCostUsd > 0 && report.Totals.InputCostUsd + report.Totals.OutputCostUsd == report.Totals.EstimatedCostUsd, "input and output cost");
            Assert.True(report.ByModel.Count == 1 && report.ByModel[0].EndpointName == "stub research" && report.ByModel[0].EstimatedCostUsd == report.Totals.EstimatedCostUsd, "one model");
            Assert.True(report.ByTask.Any(t => t.Task == ModelTaskEnum.Extraction) && report.ByTask.Sum(t => t.LlmCallCount) == run.LlmCallCount, "by task");
            Assert.True(report.CostPerNewFindingUsd.HasValue && Math.Abs(report.CostPerNewFindingUsd.Value - report.Totals.EstimatedCostUsd!.Value / run.NewFindingCount) < 0.000001m, "cost per new finding");

            EnumerationResult<LlmCall> extractCalls = (await f.User.Client.GetAsync("/v1.0/api/llm-calls?runStageId=" + extract.Id + "&pageSize=100", token).ConfigureAwait(false)).Expect(200, "calls by stage").Json<EnumerationResult<LlmCall>>();
            Assert.True(extractCalls.Objects.Count == extract.LlmCallCount && extractCalls.Objects.All(c => c.RunStageId == extract.Id && c.RunId == run.Id), "calls filter by stage");
            EnumerationResult<LlmCall> scoped = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/llm-calls?runStageId=" + extract.Id + "&pageSize=100", token).ConfigureAwait(false)).Expect(200, "run calls by stage").Json<EnumerationResult<LlmCall>>();
            Assert.Equal(extract.LlmCallCount, scoped.Objects.Count, "the run's own call list filters by stage");
            MyMorningNews.Core.Analytics.RunsReport analytics = (await f.User.Client.GetAsync("/v1.0/api/analytics/runs?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Expect(200, "analytics").Json<MyMorningNews.Core.Analytics.RunsReport>();
            Assert.True(analytics.TotalCostUsd == run.EstimatedCostUsd && analytics.Runs.Single(r => r.RunId == run.Id).EstimatedCostUsd == run.EstimatedCostUsd
                && analytics.Stages.Single(s => s.Stage == "Extract").TotalCostUsd == extract.EstimatedCostUsd, "analytics carry run, day, and stage cost");
            EnumerationResult<Run> byCost = (await f.User.Client.GetAsync("/v1.0/api/runs?sortBy=estimatedCostUsd&sortDirection=Descending", token).ConfigureAwait(false)).Expect(200, "runs by cost").Json<EnumerationResult<Run>>();
            Assert.True(byCost.Objects.Count > 0 && byCost.Objects[0].EstimatedCostUsd >= byCost.Objects[byCost.Objects.Count - 1].EstimatedCostUsd.GetValueOrDefault(), "runs sort by cost");

            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            Tenant other = await TestFixtures.CreateTenantAsync(admin, token).ConfigureAwait(false);
            TestUser stranger = await TestFixtures.CreateUserAsync(admin, other.Id, true, token).ConfigureAwait(false);
            (await stranger.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/costs", token).ConfigureAwait(false)).Expect(404, "another tenant cannot see the cost");
        }

        private static async Task FullRunAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates and the rules that govern them.", "/pipeline", token).ConfigureAwait(false);
            Prediction open = await f.Server.Context.Database.Predictions.CreateAsync(new Prediction
            {
                TenantId = f.Topic.TenantId, RunId = "run_seed", TopicId = f.Topic.Id, UserId = f.Topic.UserId, Statement = "The state will announce new heat pump rebates this year.", Confidence = 0.8, HorizonUtc = DateTime.UtcNow.AddDays(30)
            }, token).ConfigureAwait(false);

            Run run = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(run.Status == RunStatusEnum.Completed, "completed: " + run.Status + " " + run.ErrorMessage + " " + run.Summary);
            List<RunStage> stages = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Expect(200, "stages").Json<EnumerationResult<RunStage>>().Objects;
            Assert.True(stages.Count == 15 && stages.All(s => s.Status == StageStatusEnum.Succeeded), "all stages succeeded: " + String.Join(", ", stages.Select(s => s.Stage + "=" + s.Status + (s.ErrorMessage == null ? String.Empty : "(" + s.ErrorMessage + ")"))));
            Assert.True(stages.Single(s => s.Stage == "Extract").ErrorMessage!.Contains("could not be verified", StringComparison.Ordinal), "unverified quotes noted");

            List<SearchResult> results = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/results", token).ConfigureAwait(false)).Json<EnumerationResult<SearchResult>>().Objects;
            Assert.True(results.Count(r => r.Disposition == SearchResultDispositionEnum.Fetched) == 2 && results.Count(r => r.Disposition == SearchResultDispositionEnum.SkippedDuplicate) == 2 && !results.Any(r => r.Url.Contains("blocked.test", StringComparison.Ordinal)),
                "blocked domains excluded at search; repeats across queries skipped: " + String.Join(", ", results.Select(r => r.Disposition)));

            EnumerationResult<Finding> findings = (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>();
            Assert.True(findings.Objects.Count == 2, "two verified findings, unsupported claim discarded (" + findings.Objects.Count + ")");
            Finding top = findings.Objects[0];
            Assert.True(top.Title == "Heat pump rebates expand" && top.Rank == 1 && top.LlmScore == 92 && top.Tier != FindingTierEnum.BelowThreshold && top.DimensionId != null && top.RecencyScore > 90, "top finding ranked and scored");
            Assert.True(findings.Objects[1].RelevanceScore < top.RelevanceScore, "ordered by relevance");
            Assert.True(run.NewFindingCount == 2 && run.SourceCount == 2 && run.InputTokens > 0 && run.EstimatedCostUsd > 0 && run.ContextSnapshotHash != null, "run totals");
            Assert.True(run.Summary!.StartsWith("Rebates expanded", StringComparison.Ordinal) && run.Summary.Contains("Incentives", StringComparison.Ordinal), "synthesized summary");

            FindingDetailResponse detail = (await f.User.Client.GetAsync("/v1.0/api/findings/" + top.Id, token).ConfigureAwait(false)).Expect(200, "detail").Json<FindingDetailResponse>();
            Assert.True(detail.Evidence.Count == 1 && detail.Evidence[0].Evidence.Verified && detail.Evidence[0].Evidence.Quote.StartsWith("The state announced", StringComparison.Ordinal) && detail.Evidence[0].SourceUrl!.EndsWith("/news/a.html", StringComparison.Ordinal),
                "verified evidence with source");

            EnumerationResult<Prediction> preds = (await f.User.Client.GetAsync("/v1.0/api/predictions?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Prediction>>();
            Assert.True(preds.Objects.Any(p => p.Statement.StartsWith("California will open", StringComparison.Ordinal) && p.Status == PredictionStatusEnum.Open && p.HorizonUtc.Year == 2027), "new prediction");
            PredictionDetailResponse reviewed = (await f.User.Client.GetAsync("/v1.0/api/predictions/" + open.Id, token).ConfigureAwait(false)).Json<PredictionDetailResponse>();
            Assert.True(reviewed.Prediction.Status == PredictionStatusEnum.ProposedResolved && reviewed.Reviews.Count == 1 && reviewed.Reviews[0].ProposedStatus == PredictionStatusEnum.Accurate && reviewed.Reviews[0].FindingIds.Contains(top.Id), "review proposed with evidence");
            Prediction accepted = (await f.User.Client.PostAsync("/v1.0/api/prediction-reviews/" + reviewed.Reviews[0].Id + "/accept", null, token).ConfigureAwait(false)).Expect(200, "accept").Json<Prediction>();
            Assert.True(accepted.Status == PredictionStatusEnum.Accurate && accepted.ResolvedBy == "AgentConfirmed" && Math.Abs(accepted.BrierScore!.Value - 0.04) < 0.0001, "accepted with Brier score");

            EnumerationResult<Suggestion> sugs = (await f.User.Client.GetAsync("/v1.0/api/suggestions?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Suggestion>>();
            Assert.True(sugs.Objects.Count == 1 && sugs.Objects[0].Priority == SuggestionPriorityEnum.High && sugs.Objects[0].FindingIds.Contains(top.Id), "suggestion linked");
            EnumerationResult<LlmCall> calls = (await f.User.Client.GetAsync("/v1.0/api/llm-calls?pageSize=100", token).ConfigureAwait(false)).Json<EnumerationResult<LlmCall>>();
            Assert.True(calls.Objects.Where(c => c.RunId == run.Id).Select(c => c.PromptKey).Distinct().Count() >= 7, "calls attributed to the run");
        }

        private static async Task SecondRunAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { historyMode = "RecentIssues" }, token).ConfigureAwait(false)).Expect(200, "enable historical comparison");
            Run first = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(first.Status == RunStatusEnum.Completed, "first run: " + first.ErrorMessage);
            Run second = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(second.Status == RunStatusEnum.Completed && second.NewFindingCount == 0 && second.Summary!.StartsWith("Nothing new", StringComparison.Ordinal), "seen pages skipped: " + second.Summary);
            List<SearchResult> results = (await f.User.Client.GetAsync("/v1.0/api/runs/" + second.Id + "/results", token).ConfigureAwait(false)).Json<EnumerationResult<SearchResult>>().Objects;
            Assert.True(results.Count(r => r.Disposition == SearchResultDispositionEnum.SkippedSeen) == 2, "skipped as seen");

            (await f.User.Client.PutAsync("/v1.0/api/search-providers/" + f.Provider.Id, new { endpoint = StubModelServer.Shared.BaseUrl + "/pipeline2" }, token).ConfigureAwait(false)).Expect(200, "switch provider");
            Run third = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(third.Status == RunStatusEnum.Completed && third.DuplicateCount == 1 && third.NewFindingCount == 0, "same story on a new page is a duplicate (dup " + third.DuplicateCount + ", new " + third.NewFindingCount + ")");
            EnumerationResult<Finding> withDup = (await f.User.Client.GetAsync("/v1.0/api/findings?runId=" + third.Id + "&includeDuplicates=true", token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>();
            Assert.True(withDup.Objects.Count == 1 && withDup.Objects[0].IsDuplicate && withDup.Objects[0].DuplicateOfFindingId != null, "duplicate saved and linked");
        }

        private static async Task LargeHistoryAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { historyMode = "RecentIssues" }, token).ConfigureAwait(false)).Expect(200, "enable historical comparison");
            Run first = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(first.Status == RunStatusEnum.Completed && first.NewFindingCount == 2, "first run: " + first.Status + " " + first.ErrorMessage);
            MyMorningNews.Core.Database.DatabaseDriverBase db = f.Server.Context.Database;
            string tenant = f.Topic.TenantId;
            List<SearchResult> fetched = (await db.SearchResults.EnumerateAsync(new SearchResultFilter { TenantId = tenant, RunId = first.Id, Disposition = SearchResultDispositionEnum.Fetched, PageSize = 10 }, token).ConfigureAwait(false)).Objects;
            List<Finding> original = (await db.Findings.EnumerateAsync(new FindingFilter { TenantId = tenant, RunId = first.Id, PageSize = 10 }, token).ConfigureAwait(false)).Objects;
            Assert.True(fetched.Count == 2 && original.Count == 2, "two pages and two findings to bury");

            // Bury them under 1,100 newer fetched results and 1,100 newer findings of the same topic and finished run:
            // more history than the 1,000 rows the stages used to load, newest first.
            const int extra = 1100;
            for (int start = 0; start < extra; start += 20)
            {
                await Task.WhenAll(Enumerable.Range(start, Math.Min(20, extra - start)).Select(async i =>
                {
                    await db.SearchResults.CreateAsync(new SearchResult
                    {
                        TenantId = tenant, SearchQueryId = fetched[0].SearchQueryId, RunId = first.Id, TopicId = f.Topic.Id, Url = "http://history.test/page-" + i, CanonicalUrlHash = "history" + i.ToString("D8"),
                        Rank = 1, Disposition = SearchResultDispositionEnum.Fetched
                    }, token).ConfigureAwait(false);
                    await db.Findings.CreateAsync(new Finding
                    {
                        TenantId = tenant, RunId = first.Id, TopicId = f.Topic.Id, UserId = f.Topic.UserId, Title = "Unrelated ledger entry number " + i, Summary = "Filler " + i + ".", Tier = FindingTierEnum.BelowThreshold
                    }, token).ConfigureAwait(false);
                })).ConfigureAwait(false);
            }

            Assert.True(await db.SearchResults.CountAsync(new SearchResultFilter { TenantId = tenant, TopicId = f.Topic.Id, Disposition = SearchResultDispositionEnum.Fetched }, token).ConfigureAwait(false) == extra + 2
                && await db.Findings.CountAsync(new FindingFilter { TenantId = tenant, TopicId = f.Topic.Id }, token).ConfigureAwait(false) == extra + 2, "history is larger than 1,000 rows");

            HashSet<string> seen = await db.SearchResults.SeenUrlHashesAsync(tenant, f.Topic.Id, fetched.Select(r => r.CanonicalUrlHash).Append("never-fetched"), "run_other", token).ConfigureAwait(false);
            Assert.True(seen.Count == 2 && fetched.All(r => seen.Contains(r.CanonicalUrlHash)), "the oldest pages are still reported as seen (" + seen.Count + ")");
            Assert.True((await db.SearchResults.SeenUrlHashesAsync(tenant, f.Topic.Id, fetched.Select(r => r.CanonicalUrlHash), first.Id, token).ConfigureAwait(false)).Count == 0, "a run's own results are not its history");

            DateTime since = DateTime.UtcNow.AddDays(-90);
            List<Finding> newest = await db.Findings.DedupeHistoryAsync(tenant, f.Topic.Id, since, null, 100, token).ConfigureAwait(false);
            Assert.True(newest.Count == 100 && !newest.Any(x => original.Any(o => o.Id == x.Id)), "the comparison window is the newest findings up to the stated limit");
            List<Finding> exact = await db.Findings.DedupeTitleMatchesAsync(tenant, f.Topic.Id, new[] { "  " + original[0].Title.ToUpperInvariant() + " ", "No such title" }, since, null, token).ConfigureAwait(false);
            Assert.True(exact.Count == 1 && exact[0].Id == original[0].Id, "an exact title repeat is found beyond the window, ignoring case and spacing (" + exact.Count + ")");
            Assert.True((await db.Findings.DedupeTitleMatchesAsync(tenant, f.Topic.Id, new[] { original[0].Title }, since, first.Id, token).ConfigureAwait(false)).Count == 0, "the excluded run's findings are left out");
            List<Finding> many = await db.Findings.ReadManyAsync(tenant, original.Select(o => o.Id).Append("fnd_missing"), token).ConfigureAwait(false);
            Assert.True(many.Count == 2 && (await db.Findings.ReadManyAsync("ten_other", original.Select(o => o.Id), token).ConfigureAwait(false)).Count == 0, "findings are read by identifier within the tenant");

            Run second = await RunAsync(f, token).ConfigureAwait(false);
            List<SearchResult> results = (await f.User.Client.GetAsync("/v1.0/api/runs/" + second.Id + "/results", token).ConfigureAwait(false)).Json<EnumerationResult<SearchResult>>().Objects;
            Assert.True(second.Status == RunStatusEnum.Completed && second.NewFindingCount == 0 && results.Count(r => r.Disposition == SearchResultDispositionEnum.SkippedSeen) == 2 && !results.Any(r => r.Disposition == SearchResultDispositionEnum.Fetched),
                "old pages are skipped as seen, not fetched again: " + second.Status + " " + String.Join(", ", results.Select(r => r.Disposition)));

            (await f.User.Client.PutAsync("/v1.0/api/search-providers/" + f.Provider.Id, new { endpoint = StubModelServer.Shared.BaseUrl + "/pipeline2" }, token).ConfigureAwait(false)).Expect(200, "switch provider");
            Run third = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(third.Status == RunStatusEnum.Completed && third.DuplicateCount == 1 && third.NewFindingCount == 0, "the same story on a new page is still a duplicate of the old finding (dup " + third.DuplicateCount + ", new " + third.NewFindingCount + ")");
            EnumerationResult<Finding> withDup = (await f.User.Client.GetAsync("/v1.0/api/findings?runId=" + third.Id + "&includeDuplicates=true", token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>();
            Assert.True(withDup.Objects.Count == 1 && withDup.Objects[0].IsDuplicate && original.Any(o => o.Id == withDup.Objects[0].DuplicateOfFindingId), "the duplicate is linked to the old finding");
        }

        private static async Task SeenOnlyAfterFinishedRunsAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { historyMode = "RecentIssues" }, token).ConfigureAwait(false)).Expect(200, "enable historical comparison");
            Run queued = (await f.User.Client.PostAsync("/v1.0/api/topics/" + f.Topic.Id + "/run?dryRun=true", null, token).ConfigureAwait(false)).Expect(202, "dry run").Json<Run>();
            Run dry = await RunWaiter.FinishAsync(f.Server, queued, token).ConfigureAwait(false);
            Assert.True(dry.Status == RunStatusEnum.Completed && dry.IsDryRun, "dry run: " + dry.Status + " " + dry.ErrorMessage);
            Run real = await RunAsync(f, token).ConfigureAwait(false);
            List<SearchResult> afterDry = (await f.User.Client.GetAsync("/v1.0/api/runs/" + real.Id + "/results", token).ConfigureAwait(false)).Json<EnumerationResult<SearchResult>>().Objects;
            Assert.True(real.NewFindingCount == 2 && afterDry.Count(r => r.Disposition == SearchResultDispositionEnum.Fetched) == 2 && !afterDry.Any(r => r.Disposition == SearchResultDispositionEnum.SkippedSeen),
                "a dry run does not use up pages (found by the benchmark suite): " + real.NewFindingCount + " new, " + String.Join(", ", afterDry.Select(r => r.Disposition)));

            PipelineFixture g = await FixtureAsync("Track residential heat pump rebates. FAILEXTRACT", "/pipeline", token).ConfigureAwait(false);
            (await g.User.Client.PutAsync("/v1.0/api/topics/" + g.Topic.Id, new { historyMode = "RecentIssues" }, token).ConfigureAwait(false)).Expect(200, "enable historical comparison");
            Run failed = await RunAsync(g, token).ConfigureAwait(false);
            Assert.True(failed.Status == RunStatusEnum.Failed && failed.ErrorMessage!.Contains("Extract", StringComparison.Ordinal), "extraction failure fails the run: " + failed.Status + " " + failed.ErrorMessage);
            (await g.User.Client.PutAsync("/v1.0/api/topics/" + g.Topic.Id, new { brief = "Track residential heat pump rebates." }, token).ConfigureAwait(false)).Expect(200, "fix brief");
            Run recovered = await RunAsync(g, token).ConfigureAwait(false);
            List<SearchResult> afterFailure = (await g.User.Client.GetAsync("/v1.0/api/runs/" + recovered.Id + "/results", token).ConfigureAwait(false)).Json<EnumerationResult<SearchResult>>().Objects;
            Assert.True(recovered.Status == RunStatusEnum.Completed && recovered.NewFindingCount == 2 && afterFailure.Count(r => r.Disposition == SearchResultDispositionEnum.Fetched) == 2,
                "the run after a failure recovers its pages (found by the benchmark suite): " + recovered.Status + ", " + recovered.NewFindingCount + " new, " + String.Join(", ", afterFailure.Select(r => r.Disposition)));
            Run third = await RunAsync(g, token).ConfigureAwait(false);
            List<SearchResult> afterSuccess = (await g.User.Client.GetAsync("/v1.0/api/runs/" + third.Id + "/results", token).ConfigureAwait(false)).Json<EnumerationResult<SearchResult>>().Objects;
            Assert.True(afterSuccess.Count(r => r.Disposition == SearchResultDispositionEnum.SkippedSeen) == 2, "pages from a completed run are still skipped as seen");
        }

        private static async Task FailuresAsync(CancellationToken token)
        {
            PipelineFixture dead = await FixtureAsync("Track heat pumps.", "/pipeline", token).ConfigureAwait(false);
            (await dead.User.Client.PutAsync("/v1.0/api/search-providers/" + dead.Provider.Id, new { endpoint = "http://127.0.0.1:1" }, token).ConfigureAwait(false)).Expect(200, "break provider");
            Run failed = await RunAsync(dead, token).ConfigureAwait(false);
            Assert.True(failed.Status == RunStatusEnum.Failed && failed.ErrorMessage!.Contains("Search failed", StringComparison.Ordinal), "critical failure: " + failed.ErrorMessage);
            List<RunStage> stages = (await dead.User.Client.GetAsync("/v1.0/api/runs/" + failed.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Json<EnumerationResult<RunStage>>().Objects;
            Assert.True(stages.Last().Stage == "Search" && stages.Last().Status == StageStatusEnum.Failed, "stopped at search");

            PipelineFixture partial = await FixtureAsync("Track heat pump rebates. FAILPREDICT", "/pipeline", token).ConfigureAwait(false);
            Run run = await RunAsync(partial, token).ConfigureAwait(false);
            Assert.True(run.Status == RunStatusEnum.PartiallySucceeded && run.NewFindingCount == 2 && run.Summary!.Contains("Predict", StringComparison.Ordinal), "optional failure: " + run.Status + " " + run.Summary);
            List<RunStage> ps = (await partial.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Json<EnumerationResult<RunStage>>().Objects;
            Assert.True(ps.Single(s => s.Stage == "Predict").Status == StageStatusEnum.Failed && ps.Single(s => s.Stage == "Suggest").Status == StageStatusEnum.Succeeded, "later stages still ran");
        }

        private static async Task ApiAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            Run run = await RunAsync(f, token).ConfigureAwait(false);
            EnumerationResult<Finding> high = (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id + "&minScore=70", token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>();
            Assert.True(high.Objects.All(x => x.RelevanceScore >= 70) && high.Objects.Count >= 1 && high.TotalRecords == high.Objects.Count, "min score filtered in the query, total matches");
            EnumerationResult<SourceItem> sources = (await f.User.Client.GetAsync("/v1.0/api/sources?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Expect(200, "sources").Json<EnumerationResult<SourceItem>>();
            Assert.True(sources.TotalRecords == 2 && sources.Objects.All(x => x.ContentText == null && x.CanonicalUrl.Contains("/news/", StringComparison.Ordinal)), "sources listed without content");
            Assert.Equal(1L, (await f.User.Client.GetAsync("/v1.0/api/sources?topicId=" + f.Topic.Id + "&search=b.html", token).ConfigureAwait(false)).Json<EnumerationResult<SourceItem>>().TotalRecords, "source search");
            Assert.Equal("a\tb\nc", MyMorningNews.Core.Pipeline.Stages.FetchStage.Clean("a\u0000\tb\nc\u0007"), "NUL and control characters removed");
            List<SearchQuery> queries = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/queries", token).ConfigureAwait(false)).Expect(200, "queries").Json<EnumerationResult<SearchQuery>>().Objects;
            Assert.True(queries.Count == 2 && queries.All(q => q.Succeeded && q.Provider == "Searxng"), "queries recorded");
            EnumerationResult<Suggestion> sugs = (await f.User.Client.GetAsync("/v1.0/api/suggestions?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Suggestion>>();
            (await f.User.Client.PutAsync("/v1.0/api/suggestions/" + sugs.Objects[0].Id + "/status", new { status = "Snoozed" }, token).ConfigureAwait(false)).Expect(400, "snooze needs a time");
            Suggestion snoozed = (await f.User.Client.PutAsync("/v1.0/api/suggestions/" + sugs.Objects[0].Id + "/status", new { status = "Snoozed", snoozedUntilUtc = DateTime.UtcNow.AddDays(3) }, token).ConfigureAwait(false))
                .Expect(200, "snooze").Json<Suggestion>();
            Assert.True(snoozed.Status == SuggestionStatusEnum.Snoozed && snoozed.SnoozedUntilUtc.HasValue && snoozed.StatusChangedUtc.HasValue, "snoozed");
            EnumerationResult<Prediction> preds = (await f.User.Client.GetAsync("/v1.0/api/predictions?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Prediction>>();
            (await f.User.Client.PostAsync("/v1.0/api/predictions/" + preds.Objects[0].Id + "/resolve", new { status = "Open" }, token).ConfigureAwait(false)).Expect(400, "open is not a resolution");
            Prediction resolved = (await f.User.Client.PostAsync("/v1.0/api/predictions/" + preds.Objects[0].Id + "/resolve", new { status = "Inaccurate", note = "Did not happen." }, token).ConfigureAwait(false))
                .Expect(200, "resolve").Json<Prediction>();
            Assert.True(resolved.Status == PredictionStatusEnum.Inaccurate && resolved.ResolvedBy == "User" && Math.Abs(resolved.BrierScore!.Value - 0.49) < 0.0001, "resolved with Brier score");

            TestUser other = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), f.Topic.TenantId, false, token).ConfigureAwait(false);
            EnumerationResult<Finding> theirs = (await other.Client.GetAsync("/v1.0/api/findings", token).ConfigureAwait(false)).Expect(200, "member list").Json<EnumerationResult<Finding>>();
            Assert.Equal(0, theirs.Objects.Count, "another member sees none");
            Assert.Equal(0L, (await other.Client.GetAsync("/v1.0/api/sources", token).ConfigureAwait(false)).Json<EnumerationResult<SourceItem>>().TotalRecords, "another member sees no sources");
            (await other.Client.GetAsync("/v1.0/api/findings/" + high.Objects[0].Id, token).ConfigureAwait(false)).Expect(404, "finding private");
            (await other.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Expect(404, "run private");
            (await other.Client.GetAsync("/v1.0/api/sources/" + sources.Objects[0].Id, token).ConfigureAwait(false)).Expect(404, "source private to the member whose topics found it");
            (await f.User.Client.GetAsync("/v1.0/api/sources/" + sources.Objects[0].Id, token).ConfigureAwait(false)).Expect(200, "owner reads the source");

            FindingDetailResponse detail = (await f.User.Client.GetAsync("/v1.0/api/findings/" + high.Objects[0].Id, token).ConfigureAwait(false)).Json<FindingDetailResponse>();
            string evidenceId = detail.Evidence[0].Evidence.Id;
            EvidenceView ev = (await f.User.Client.GetAsync("/v1.0/api/evidence/" + evidenceId, token).ConfigureAwait(false)).Expect(200, "evidence").Json<EvidenceView>();
            Assert.True(ev.Evidence.Id == evidenceId && !String.IsNullOrEmpty(ev.SourceUrl), "evidence with its source");
            (await other.Client.GetAsync("/v1.0/api/evidence/" + evidenceId, token).ConfigureAwait(false)).Expect(404, "evidence private");
            EnumerationResult<LlmCall> runCalls = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/llm-calls?pageSize=500", token).ConfigureAwait(false)).Expect(200, "run calls").Json<EnumerationResult<LlmCall>>();
            Assert.True(runCalls.Objects.Count > 0 && runCalls.Objects.All(c => c.RunId == run.Id) && runCalls.Objects.SequenceEqual(runCalls.Objects.OrderBy(c => c.CreatedUtc)), "run calls oldest first");
            (await other.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/llm-calls", token).ConfigureAwait(false)).Expect(404, "run calls private");

            string fid = high.Objects[0].Id;
            (await f.User.Client.PutAsync("/v1.0/api/findings/" + fid, new { }, token).ConfigureAwait(false)).Expect(400, "nothing to change");
            Finding pinned = (await f.User.Client.PutAsync("/v1.0/api/findings/" + fid, new { pinned = true }, token).ConfigureAwait(false)).Expect(200, "pin").Json<Finding>();
            Assert.True(pinned.Pinned && !pinned.Hidden, "pinned");
            Assert.Equal(1L, (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id + "&pinned=true", token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().TotalRecords, "pinned filter");
            long before = (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().TotalRecords;
            (await f.User.Client.PutAsync("/v1.0/api/findings/" + fid, new { hidden = true }, token).ConfigureAwait(false)).Expect(200, "hide");
            Assert.Equal(before - 1, (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().TotalRecords, "hidden left out");
            Assert.Equal(before, (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id + "&includeHidden=true", token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().TotalRecords, "includeHidden");
            (await other.Client.PutAsync("/v1.0/api/findings/" + fid, new { hidden = false }, token).ConfigureAwait(false)).Expect(404, "others cannot change it");
            (await other.Client.DeleteAsync("/v1.0/api/findings/" + fid, token).ConfigureAwait(false)).Expect(404, "others cannot delete it");
            string doomed = (await f.User.Client.GetAsync("/v1.0/api/findings?topicId=" + f.Topic.Id + "&includeBelowThreshold=true&includeHidden=true&pageSize=100", token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().Objects.First(x => x.Id != fid).Id;
            (await f.User.Client.DeleteAsync("/v1.0/api/findings/" + doomed, token).ConfigureAwait(false)).Expect(204, "delete finding");
            (await f.User.Client.GetAsync("/v1.0/api/findings/" + doomed, token).ConfigureAwait(false)).Expect(404, "gone");
            Assert.Equal(0L, await f.Server.Context.Database.FindingEvidence.CountAsync(new FindingEvidenceFilter { TenantId = f.Topic.TenantId, FindingId = doomed }, token).ConfigureAwait(false), "evidence links removed");

            TestResponse wrongRating = (await f.User.Client.PostAsync("/v1.0/api/feedback", new { targetType = "Finding", targetId = fid, accuracy = "Accurate" }, token).ConfigureAwait(false)).Expect(400, "accuracy does not apply to a finding");
            Assert.True(!wrongRating.Body.Contains("(Parameter", StringComparison.Ordinal), "no parameter suffix in the message");
            (await f.User.Client.PostAsync("/v1.0/api/feedback", new { targetType = "Finding", targetId = fid, relevance = "Relevant", reason = "Kept for the cascade check" }, token).ConfigureAwait(false)).Expect(201, "rate before delete");
            (await f.User.Client.PostAsync("/v1.0/api/learned-preferences", new { topicId = f.Topic.Id, statement = "Prefer primary sources." }, token).ConfigureAwait(false)).Expect(201, "topic preference");
            Schedule sched = (await f.User.Client.PostAsync("/v1.0/api/schedules", new { ownerId = f.Topic.Id, intervalType = "EveryNMinutes", intervalValue = 30 }, token).ConfigureAwait(false)).Expect(201, "schedule").Json<Schedule>();
            (await f.User.Client.DeleteAsync("/v1.0/api/topics/" + f.Topic.Id, token).ConfigureAwait(false)).Expect(204, "delete topic");
            Assert.True(await f.Server.Context.Database.Schedules.ReadAsync(f.Topic.TenantId, sched.Id, token).ConfigureAwait(false) == null, "schedule deleted with the topic");
            Assert.True(await f.Server.Context.Database.Runs.ReadAsync(f.Topic.TenantId, run.Id, token).ConfigureAwait(false) == null, "runs deleted with the topic");
            Assert.True(await f.Server.Context.Database.Findings.ReadAsync(f.Topic.TenantId, high.Objects[0].Id, token).ConfigureAwait(false) == null, "findings deleted with the topic");
            Assert.Equal(0L, await f.Server.Context.Database.Briefings.CountAsync(new MyMorningNews.Core.Requests.BriefingFilter { TenantId = f.Topic.TenantId, TopicId = f.Topic.Id }, token).ConfigureAwait(false), "briefings deleted with the topic");
            Assert.Equal(0L, await f.Server.Context.Database.SearchResults.CountAsync(new SearchResultFilter { TenantId = f.Topic.TenantId, RunId = run.Id }, token).ConfigureAwait(false), "search results deleted with the topic");
            Assert.Equal(0L, await f.Server.Context.Database.RunStages.CountAsync(new RunStageFilter { TenantId = f.Topic.TenantId, RunId = run.Id }, token).ConfigureAwait(false), "run stages deleted with the topic");
            Assert.Equal(0L, await f.Server.Context.Database.Feedback.CountAsync(new FeedbackFilter { TenantId = f.Topic.TenantId, TopicId = f.Topic.Id }, token).ConfigureAwait(false), "feedback deleted with the topic");
            Assert.Equal(0L, await f.Server.Context.Database.LearnedPreferences.CountAsync(new LearnedPreferenceFilter { TenantId = f.Topic.TenantId, TopicId = f.Topic.Id }, token).ConfigureAwait(false), "preferences deleted with the topic");
            EnumerationResult<LlmCall> kept = (await f.User.Client.GetAsync("/v1.0/api/llm-calls?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<LlmCall>>();
            Assert.True(kept.Objects.Count > 0, "model call records kept for cost accounting");
        }

        private static async Task AgenticAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            Topic on = (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { agenticSearch = true }, token).ConfigureAwait(false)).Expect(200, "opt in").Json<Topic>();
            Assert.True(on.AgenticSearch, "agentic search on");
            Run run = await RunAsync(f, token).ConfigureAwait(false);
            Assert.True(run.Status == RunStatusEnum.Completed, "completed: " + run.Status + " " + run.ErrorMessage + " " + run.Summary);
            List<RunToolCall> calls = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/tool-calls", token).ConfigureAwait(false)).Expect(200, "tool calls").Json<EnumerationResult<RunToolCall>>().Objects;
            Assert.True(calls.Count == 2 && calls[0].Tool == "web_search" && calls[1].Tool == "fetch_url" && calls.All(c => c.Succeeded && c.ResultCharacters > 0), "web_search then fetch_url, logged: " + String.Join(",", calls.Select(c => c.Tool + "=" + c.Succeeded + ":" + c.ErrorMessage)));
            List<SearchQuery> queries = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/queries", token).ConfigureAwait(false)).Json<EnumerationResult<SearchQuery>>().Objects;
            Assert.True(queries.Any(q => q.Rationale == "Agentic search"), "the agent's searches are recorded");
            List<RunStage> stages = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Json<EnumerationResult<RunStage>>().Objects;
            Assert.True(stages.Single(st => st.Stage == "Search").ErrorMessage!.Contains("Agentic search", StringComparison.Ordinal), "search stage says it ran agentically");
            EnumerationResult<Finding> found = (await f.User.Client.GetAsync("/v1.0/api/findings?runId=" + run.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>();
            Assert.True(found.TotalRecords >= 1, "findings extracted from the picked pages");
            EnumerationResult<LlmCall> llm = (await f.User.Client.GetAsync("/v1.0/api/llm-calls?runId=" + run.Id + "&promptKey=research.agentic-search", token).ConfigureAwait(false)).Json<EnumerationResult<LlmCall>>();
            Assert.True(llm.Objects.Count == 1 && llm.Objects[0].ToolNames.Contains("web_search") && llm.Objects[0].ToolNames.Contains("fetch_url"), "one model call record with the tools it used");

            Run plain = await RunWithoutAgentAsync(f, token).ConfigureAwait(false);
            Assert.Equal(0, (await f.User.Client.GetAsync("/v1.0/api/runs/" + plain.Id + "/tool-calls", token).ConfigureAwait(false)).Json<EnumerationResult<RunToolCall>>().Objects.Count, "off again: fixed query plan, no tool calls");
        }

        private static async Task<Run> RunWithoutAgentAsync(PipelineFixture f, CancellationToken token)
        {
            (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { agenticSearch = false }, token).ConfigureAwait(false)).Expect(200, "opt out");
            return await RunAsync(f, token).ConfigureAwait(false);
        }

        private static async Task McpRegistryAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            MyMorningNews.McpServer.McpServerSettings settings = new MyMorningNews.McpServer.McpServerSettings
            {
                ApiUrl = await SharedTestServer.GetBaseUrlAsync(token).ConfigureAwait(false), Hostname = "127.0.0.1", Port = PortAllocator.GetFreePort(), CredentialCacheSeconds = 0, TelemetryEnabled = false
            };
            using (MyMorningNews.McpServer.McpHost host = new MyMorningNews.McpServer.McpHost(settings))
            {
                await host.StartHttpAsync(token).ConfigureAwait(false);
                TestUser member = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), f.Topic.TenantId, false, token).ConfigureAwait(false);
                (await member.Client.PostAsync("/v1.0/api/mcp-servers", new { name = "Mine", url = host.HttpBaseUrl + "mcp" }, token).ConfigureAwait(false)).Expect(403, "members cannot register servers");
                (await f.User.Client.PostAsync("/v1.0/api/mcp-servers", new { name = "Bad", url = "stdio:///usr/bin/thing" }, token).ConfigureAwait(false)).Expect(400, "http or https only");

                McpServer noAuth = (await f.User.Client.PostAsync("/v1.0/api/mcp-servers", new { name = "Self no auth", url = host.HttpBaseUrl + "mcp" }, token).ConfigureAwait(false)).Expect(201, "register").Json<McpServer>();
                (await f.User.Client.PostAsync("/v1.0/api/mcp-servers/" + noAuth.Id + "/discover", null, token).ConfigureAwait(false)).Expect(502, "the server wants credentials");

                VaultCredential cred = (await f.User.Client.PostAsync("/v1.0/api/vault/credentials", new { name = "self mcp token", kind = "BearerToken", provider = "Mcp", secret = f.User.Client.Token }, token).ConfigureAwait(false))
                    .Expect(201, "vault credential").Json<VaultCredential>();
                McpServer server = (await f.User.Client.PutAsync("/v1.0/api/mcp-servers/" + noAuth.Id, new { name = "Self", vaultCredentialId = cred.Id }, token).ConfigureAwait(false)).Expect(200, "set credential").Json<McpServer>();
                TestResponse test = (await f.User.Client.PostAsync("/v1.0/api/mcp-servers/" + server.Id + "/test", null, token).ConfigureAwait(false)).Expect(200, "test");
                Assert.True(test.Body.Contains("\"success\":true", StringComparison.Ordinal) && test.Body.Contains("list_topics", StringComparison.Ordinal), "test lists tools: " + test.Body);
                McpServerDetailResponse discovered = (await f.User.Client.PostAsync("/v1.0/api/mcp-servers/" + server.Id + "/discover", null, token).ConfigureAwait(false)).Expect(200, "discover").Json<McpServerDetailResponse>();
                Assert.True(discovered.Tools.Count == MyMorningNews.McpServer.McpSurface.AllTools().Count && discovered.Tools.All(t => !t.Enabled) && discovered.Server.ToolCount == discovered.Tools.Count && discovered.Server.LastError == null,
                    "tools saved, all off: " + discovered.Tools.Count);
                McpServerTool listTopics = discovered.Tools.Single(t => t.Name == "list_topics");
                Assert.True(listTopics.InputSchema!.Contains("\"type\"", StringComparison.Ordinal), "input schema kept");
                McpServerTool enabled = (await f.User.Client.PutAsync("/v1.0/api/mcp-servers/" + server.Id + "/tools/" + listTopics.Id, new { enabled = true }, token).ConfigureAwait(false)).Expect(200, "enable").Json<McpServerTool>();
                Assert.True(enabled.Enabled, "tool on");
                (await member.Client.GetAsync("/v1.0/api/mcp-servers/" + server.Id, token).ConfigureAwait(false)).Expect(200, "members can read");

                string output = await f.Server.Context.Mcp.CallToolAsync((await f.Server.Context.Database.McpServers.ReadAsync(f.Topic.TenantId, server.Id, token).ConfigureAwait(false))!, "list_topics", "{}", token).ConfigureAwait(false);
                Assert.True(output.Contains(f.Topic.Id, StringComparison.Ordinal), "a tool call through the registry returns the caller's data: " + output);
                (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { mcpToolIds = new[] { listTopics.Id, "bogus" } }, token).ConfigureAwait(false)).Expect(400, "unknown tool IDs are refused");
                (await f.User.Client.PutAsync("/v1.0/api/mcp-servers/" + server.Id, new { transport = "Sse" }, token).ConfigureAwait(false)).Expect(400, "only Streamable HTTP is supported");
                Topic allow = (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { mcpToolIds = new[] { listTopics.Id } }, token).ConfigureAwait(false)).Expect(200, "allowlist").Json<Topic>();
                Assert.True(allow.McpToolIds.SequenceEqual(new[] { listTopics.Id }), "allowlist saved");

                (await f.User.Client.DeleteAsync("/v1.0/api/mcp-servers/" + server.Id, token).ConfigureAwait(false)).Expect(204, "remove");
                Topic after = (await f.Server.Context.Database.Topics.ReadAsync(f.Topic.TenantId, f.Topic.Id, token).ConfigureAwait(false))!;
                Assert.True(after.McpToolIds.Count == 0, "topics stop listing the removed server's tools");
                Assert.Equal(0L, await f.Server.Context.Database.McpServerTools.CountAsync(new McpServerToolFilter { TenantId = f.Topic.TenantId, McpServerId = server.Id }, token).ConfigureAwait(false), "tools removed with it");
            }
        }

        private static async Task RetryAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track heat pump rebates. FAILPREDICT", "/pipeline", token).ConfigureAwait(false);
            Run run = await RunAsync(f, token).ConfigureAwait(false);
            Assert.Equal(RunStatusEnum.PartiallySucceeded, run.Status, "predict failed first");
            List<RunStage> before = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Json<EnumerationResult<RunStage>>().Objects;
            (await f.User.Client.PutAsync("/v1.0/api/topics/" + f.Topic.Id, new { brief = "Track heat pump rebates." }, token).ConfigureAwait(false)).Expect(200, "fix the brief");

            (await f.User.Client.PostAsync("/v1.0/api/runs/" + run.Id + "/retry?fromStage=Bogus", null, token).ConfigureAwait(false)).Expect(400, "unknown stage");
            Run queued = (await f.User.Client.PostAsync("/v1.0/api/runs/" + run.Id + "/retry?fromStage=predict", null, token).ConfigureAwait(false)).Expect(202, "retry in place").Json<Run>();
            Assert.True(queued.Id == run.Id && queued.Status == RunStatusEnum.Queued && queued.ResumeFromStage == "Predict", "same run, queued from Predict");
            (await f.User.Client.PostAsync("/v1.0/api/runs/" + run.Id + "/retry?fromStage=Predict", null, token).ConfigureAwait(false)).Expect(409, "not while queued");
            TestUser other = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), f.Topic.TenantId, false, token).ConfigureAwait(false);
            (await other.Client.PostAsync("/v1.0/api/runs/" + run.Id + "/retry", null, token).ConfigureAwait(false)).Expect(404, "another member cannot retry it");

            Run done = await RunWaiter.FinishAsync(f.Server, queued, token).ConfigureAwait(false);
            Assert.True(done.Status == RunStatusEnum.Completed && done.ResumeFromStage == null && done.NewFindingCount == run.NewFindingCount, "completed: " + done.Status + " " + done.Summary);
            List<RunStage> after = (await f.User.Client.GetAsync("/v1.0/api/runs/" + run.Id + "/stages?pageSize=1000", token).ConfigureAwait(false)).Json<EnumerationResult<RunStage>>().Objects;
            Assert.True(after.Count == 15 && after.All(x => x.Status == StageStatusEnum.Succeeded), "every stage succeeded: " + String.Join(",", after.Select(x => x.Stage + "=" + x.Status)));
            Assert.True(after.Single(x => x.Stage == "Synthesize").Id == before.Single(x => x.Stage == "Synthesize").Id && after.Single(x => x.Stage == "Predict").Id != before.Single(x => x.Stage == "Predict").Id,
                "earlier stages kept, later stages rerun");
            Assert.True((await f.User.Client.GetAsync("/v1.0/api/predictions?topicId=" + f.Topic.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Prediction>>().Objects.Any(x => x.RunId == run.Id), "predictions made on retry");
            Assert.Equal(run.NewFindingCount, (await f.User.Client.GetAsync("/v1.0/api/findings?runId=" + run.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().TotalRecords, "no new findings from a tail retry");

            Run fresh = (await f.User.Client.PostAsync("/v1.0/api/runs/" + run.Id + "/retry?fromStage=Search", null, token).ConfigureAwait(false)).Expect(202, "retry from a research stage").Json<Run>();
            Assert.True(fresh.Id != run.Id && fresh.TopicId == f.Topic.Id && fresh.Status == RunStatusEnum.Queued, "a new run of the topic");
            await RunWaiter.FinishAsync(f.Server, fresh, token).ConfigureAwait(false);
        }

        private static async Task<List<string>> ReadEventsAsync(string url, string bearer, CancellationToken token, TaskCompletionSource<bool>? opened = null)
        {
            List<string> events = new List<string>();
            using (HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(120) })
            using (HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, url))
            {
                req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + bearer);
                req.Headers.TryAddWithoutValidation("Accept", "text/event-stream");
                using (HttpResponseMessage resp = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
                {
                    Assert.True(resp.IsSuccessStatusCode && resp.Content.Headers.ContentType?.MediaType == "text/event-stream", "event stream: " + (int)resp.StatusCode);
                    using (Stream body = await resp.Content.ReadAsStreamAsync(token).ConfigureAwait(false))
                    using (StreamReader reader = new StreamReader(body))
                    {
                        string? line;
                        while ((line = await reader.ReadLineAsync(token).ConfigureAwait(false)) != null)
                        {
                            if (line.StartsWith("event:", StringComparison.Ordinal))
                            {
                                string name = line.Substring(6).Trim();
                                events.Add(name);
                                opened?.TrySetResult(true);
                                if (name == "done") break;
                            }
                        }
                    }
                }
            }

            return events;
        }

        private static async Task RunEventsAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            string baseUrl = await SharedTestServer.GetBaseUrlAsync(token).ConfigureAwait(false);
            Run first = await RunAsync(f, token).ConfigureAwait(false);
            List<string> replay = await ReadEventsAsync(baseUrl + "/v1.0/api/runs/" + first.Id + "/events", f.User.Client.Token!, token).ConfigureAwait(false);
            Assert.True(replay.Count(e => e == "stage") == 15 && replay.Last() == "done" && !replay.Contains("run"), "a finished run replays its stages, then done: " + String.Join(",", replay));

            Run queued = (await f.User.Client.PostAsync("/v1.0/api/topics/" + f.Topic.Id + "/run", null, token).ConfigureAwait(false)).Expect(202, "run now").Json<Run>();
            TaskCompletionSource<bool> opened = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            Task<List<string>> live = ReadEventsAsync(baseUrl + "/v1.0/api/runs/" + queued.Id + "/events", f.User.Client.Token!, token, opened);
            await Task.WhenAny(opened.Task, Task.Delay(10000, token)).ConfigureAwait(false);
            Assert.True(opened.Task.IsCompleted, "stream opened while the run was queued");
            await RunWaiter.FinishAsync(f.Server, queued, token).ConfigureAwait(false);
            List<string> seen = await live.WaitAsync(TimeSpan.FromSeconds(60), token).ConfigureAwait(false);
            Assert.True(seen.First() == "run" && seen.Count(e => e == "stage") >= 15 && seen.Last() == "done", "a live run streams run, stages, and done: " + String.Join(",", seen));

            TestUser other = await TestFixtures.CreateUserAsync(await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false), f.Topic.TenantId, false, token).ConfigureAwait(false);
            (await other.Client.GetAsync("/v1.0/api/runs/" + first.Id + "/events", token).ConfigureAwait(false)).Expect(404, "another member cannot follow it");
        }

        private static async Task UserDeleteAsync(CancellationToken token)
        {
            PipelineFixture f = await FixtureAsync("Track residential heat pump rebates.", "/pipeline", token).ConfigureAwait(false);
            Run run = await RunAsync(f, token).ConfigureAwait(false);
            Finding finding = (await f.User.Client.GetAsync("/v1.0/api/findings?runId=" + run.Id, token).ConfigureAwait(false)).Json<EnumerationResult<Finding>>().Objects.First();
            (await f.User.Client.PostAsync("/v1.0/api/feedback", new { targetType = "Finding", targetId = finding.Id, relevance = "Relevant", reason = "Useful" }, token).ConfigureAwait(false)).Expect(201, "feedback");
            (await f.User.Client.PostAsync("/v1.0/api/editions", new { name = "Doomed edition" }, token).ConfigureAwait(false)).Expect(201, "edition");
            (await f.User.Client.PostAsync("/v1.0/api/feed-tokens", new { name = "doomed feed" }, token).ConfigureAwait(false)).Expect(201, "feed token");
            string tenantId = f.Topic.TenantId;
            string userId = f.User.User.Id;
            MyMorningNewsServer server = f.Server;
            Assert.True(await server.Context.Database.Editions.CountAsync(new EditionFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false) >= 1, "editions before");

            TestApiClient admin = await SharedTestServer.AdminClientAsync(token).ConfigureAwait(false);
            (await admin.DeleteAsync("/v1.0/tenants/" + tenantId + "/users/" + userId, token).ConfigureAwait(false)).Expect(204, "delete user");
            Assert.True(await server.Context.Database.Users.ReadAsync(tenantId, userId, token).ConfigureAwait(false) == null, "user gone");
            Assert.Equal(0L, await server.Context.Database.Topics.CountAsync(new TopicFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false), "topics gone");
            Assert.True(await server.Context.Database.Runs.ReadAsync(tenantId, run.Id, token).ConfigureAwait(false) == null, "runs gone, not orphaned");
            Assert.True(await server.Context.Database.Findings.ReadAsync(tenantId, finding.Id, token).ConfigureAwait(false) == null, "findings gone");
            Assert.Equal(0L, await server.Context.Database.Briefings.CountAsync(new BriefingFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false), "briefings gone");
            Assert.Equal(0L, await server.Context.Database.Editions.CountAsync(new EditionFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false), "editions gone");
            Assert.Equal(0L, await server.Context.Database.Schedules.CountAsync(new ScheduleFilter { TenantId = tenantId }, token).ConfigureAwait(false), "schedules gone");
            Assert.Equal(0L, await server.Context.Database.Feedback.CountAsync(new FeedbackFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false), "feedback gone");
            Assert.Equal(0L, await server.Context.Database.FeedTokens.CountAsync(new FeedTokenFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false), "feed tokens gone");
            Assert.Equal(0L, await server.Context.Database.Artifacts.CountAsync(new ArtifactFilter { TenantId = tenantId, UserId = userId }, token).ConfigureAwait(false), "stored files gone");
        }
    }
}
