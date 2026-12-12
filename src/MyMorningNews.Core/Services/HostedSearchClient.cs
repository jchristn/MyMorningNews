namespace MyMorningNews.Core.Services
{
    using System;
    using System.Collections.Generic;
    using System.Linq;
    using System.Net.Http;
    using System.Text;
    using System.Text.Json;
    using System.Threading;
    using System.Threading.Tasks;
    using MyMorningNews.Core.Enums;
    using MyMorningNews.Core.Models;
    using MyMorningNews.Core.Search;
    using MyMorningNews.Core.Serialization;
    using PolyPrompt.Clients;
    using PolyPrompt.Models;
    using PolyPrompt.Options;

    /// <summary>
    /// One web search through a provider's hosted search tool: OpenAI and xAI through PolyPrompt's Responses API client, and
    /// Anthropic and Gemini, whose hosted tools PolyPrompt does not offer, over HTTP. Used only by <see cref="ModelGateway"/>,
    /// which adds retries, accounting, and telemetry. Thread safety: safe for concurrent use.
    /// </summary>
    public class HostedSearchClient
    {
        #region Public-Members

        /// <summary>
        /// Most searches the model may run for one query. Default 3, minimum 1, maximum 10.
        /// </summary>
        public int MaxSearches
        {
            get { return _MaxSearches; }
            set { _MaxSearches = Math.Clamp(value, 1, 10); }
        }

        #endregion

        #region Private-Members

        private readonly ModelClientFactory _Factory;
        private int _MaxSearches = 3;

        #endregion

        #region Constructors-and-Factories

        /// <summary>
        /// Instantiate.
        /// </summary>
        /// <param name="factory">Client factory, whose HTTP client (with its egress rules) also makes the direct calls.</param>
        /// <exception cref="ArgumentNullException">factory is null.</exception>
        public HostedSearchClient(ModelClientFactory factory)
        {
            _Factory = factory ?? throw new ArgumentNullException(nameof(factory));
        }

        #endregion

        #region Public-Methods

        /// <summary>
        /// Run one hosted web search.
        /// </summary>
        /// <param name="model">Resolved model.</param>
        /// <param name="apiKey">API key.</param>
        /// <param name="system">System prompt.</param>
        /// <param name="user">User prompt.</param>
        /// <param name="token">Cancellation token.</param>
        /// <returns>Reply; <see cref="HostedSearchReply.Success"/> is false when the provider answered with an error.</returns>
        /// <exception cref="ArgumentNullException">model is null.</exception>
        /// <exception cref="ArgumentException">The provider has no hosted search, or the endpoint has no API key.</exception>
        /// <exception cref="HttpRequestException">The provider could not be reached.</exception>
        public async Task<HostedSearchReply> SearchAsync(ResolvedModel model, string? apiKey, string system, string user, CancellationToken token = default)
        {
            ArgumentNullException.ThrowIfNull(model);
            switch (model.Endpoint.Provider)
            {
                case ModelProviderEnum.OpenAi:
                case ModelProviderEnum.XAi:
                    return await ResponsesAsync(model, apiKey, system, user, token).ConfigureAwait(false);
                case ModelProviderEnum.Anthropic:
                    return await AnthropicAsync(model, Require(apiKey, model.Endpoint), system, user, token).ConfigureAwait(false);
                case ModelProviderEnum.Gemini:
                    return await GeminiAsync(model, Require(apiKey, model.Endpoint), system, user, token).ConfigureAwait(false);
                default:
                    throw new ArgumentException(model.Endpoint.Provider + " has no hosted web search.");
            }
        }

        #endregion

        #region Private-Methods

        private async Task<HostedSearchReply> ResponsesAsync(ResolvedModel model, string? apiKey, string system, string user, CancellationToken token)
        {
            bool openAi = model.Endpoint.Provider == ModelProviderEnum.OpenAi;
            ResponsesApiCompletionOptions options = openAi ? new OpenAiCompletionOptions { MaxToolCalls = _MaxSearches } : new XAiCompletionOptions();
            options.Model = model.Model;
            options.MaxTokens = model.Endpoint.MaxTokens;
            options.HostedTools = new List<ResponsesApiHostedTool> { ResponsesApiTools.WebSearch() };
            options.ReasoningEffort = Effort(model.ReasoningEffort);
            if (openAi) options.Include = new List<string> { "web_search_call.action.sources" };
            ChatRequest chat = new ChatRequest
            {
                Messages = new List<ChatMessage> { ChatMessage.System(system), ChatMessage.User(user) },
                ToolChoice = openAi ? "required" : "auto",
                Options = options
            };

            using (ProviderClientBase client = _Factory.Create(model.Endpoint, apiKey))
            {
                ChatResponse response = await client.ChatAsync(chat, token).ConfigureAwait(false);
                HostedSearchReply reply = new HostedSearchReply
                {
                    Success = response.Success, Error = response.Error, StatusCode = response.StatusCode, Text = response.Text, FinishReason = response.FinishReason, Usage = response.Usage
                };
                foreach (Citation c in response.Citations.Where(c => !String.IsNullOrWhiteSpace(c.Url))) reply.Sources.Add(new SearchHit { Url = c.Url!, Title = c.Title ?? String.Empty });
                if (reply.Sources.Count > 0) reply.SearchCount = 1;
                if (response.RawResponse.HasValue) ReadResponsesOutput(response.RawResponse.Value, reply);
                return reply;
            }
        }

        private static void ReadResponsesOutput(JsonElement raw, HostedSearchReply reply)
        {
            int searches = 0;
            foreach (JsonElement item in Items(raw, "output"))
            {
                if (Text(item, "type") != "web_search_call") continue;
                searches++;
                if (!item.TryGetProperty("action", out JsonElement action)) continue;
                string? opened = Text(action, "url");
                if (opened != null) reply.Sources.Add(new SearchHit { Url = opened });
                foreach (JsonElement source in Items(action, "sources"))
                {
                    string? url = Text(source, "url");
                    if (url != null) reply.Sources.Add(new SearchHit { Url = url, Title = Text(source, "title") ?? String.Empty });
                }
            }

            reply.SearchCount = Math.Max(reply.SearchCount, searches);
        }

        private async Task<HostedSearchReply> AnthropicAsync(ResolvedModel model, string apiKey, string system, string user, CancellationToken token)
        {
            string url = Base(model.Endpoint, "https://api.anthropic.com").TrimEnd('/');
            url += url.EndsWith("/v1", StringComparison.Ordinal) ? "/messages" : "/v1/messages";
            List<object> messages = new List<object> { new Dictionary<string, object> { ["role"] = "user", ["content"] = user } };
            HostedSearchReply total = new HostedSearchReply { Usage = new TokenUsage { PromptTokens = 0, CompletionTokens = 0, CachedPromptTokens = 0, CacheCreationTokens = 0 } };
            StringBuilder text = new StringBuilder();
            string? searchError = null;

            // The provider can pause a turn that searches for a while (pause_turn); sending the partial turn back resumes it.
            for (int turn = 0; turn < 4; turn++)
            {
                Dictionary<string, object> body = new Dictionary<string, object>
                {
                    ["model"] = model.Model,
                    ["max_tokens"] = model.Endpoint.MaxTokens,
                    ["system"] = system,
                    ["messages"] = messages,
                    ["tools"] = new List<object> { new Dictionary<string, object> { ["type"] = "web_search_20250305", ["name"] = "web_search", ["max_uses"] = _MaxSearches } }
                };
                string? effort = AnthropicEffort(model.ReasoningEffort);
                if (effort != null) body["output_config"] = new Dictionary<string, object> { ["effort"] = effort };
                Dictionary<string, string> headers = new Dictionary<string, string> { ["x-api-key"] = apiKey, ["anthropic-version"] = "2023-06-01" };
                using (JsonDocument? doc = await PostAsync(url, headers, body, model.Endpoint.TimeoutMs, total, token).ConfigureAwait(false))
                {
                    if (doc == null) return total;
                    JsonElement root = doc.RootElement;
                    total.FinishReason = Text(root, "stop_reason");
                    if (root.TryGetProperty("usage", out JsonElement usage))
                    {
                        int read = Number(usage, "cache_read_input_tokens");
                        int write = Number(usage, "cache_creation_input_tokens");
                        total.Usage!.PromptTokens += Number(usage, "input_tokens") + read + write;
                        total.Usage.CompletionTokens += Number(usage, "output_tokens");
                        total.Usage.CachedPromptTokens += read;
                        total.Usage.CacheCreationTokens += write;
                    }

                    foreach (JsonElement block in Items(root, "content"))
                    {
                        string? type = Text(block, "type");
                        if (type == "text") text.Append(Text(block, "text"));
                        if (type != "web_search_tool_result" || !block.TryGetProperty("content", out JsonElement content)) continue;
                        if (content.ValueKind == JsonValueKind.Object)
                        {
                            searchError = Text(content, "error_code") ?? "unknown error";
                            continue;
                        }

                        total.SearchCount++;
                        foreach (JsonElement r in Items(block, "content"))
                        {
                            string? found = Text(r, "url");
                            if (found != null) total.Sources.Add(new SearchHit { Url = found, Title = Text(r, "title") ?? String.Empty });
                        }
                    }

                    if (total.FinishReason != "pause_turn") break;
                    messages.Add(new Dictionary<string, object> { ["role"] = "assistant", ["content"] = root.GetProperty("content").Clone() });
                }
            }

            total.Text = text.ToString();
            if (total.SearchCount == 0 && searchError != null)
            {
                total.Success = false;
                total.Error = "web search failed: " + searchError;
                total.StatusCode = searchError == "too_many_requests" ? 429 : searchError == "unavailable" ? 503 : 400;
            }

            return total;
        }

        private async Task<HostedSearchReply> GeminiAsync(ResolvedModel model, string apiKey, string system, string user, CancellationToken token)
        {
            string name = model.Model.StartsWith("models/", StringComparison.Ordinal) ? model.Model.Substring(7) : model.Model;
            string root = Base(model.Endpoint, "https://generativelanguage.googleapis.com").TrimEnd('/');
            if (!root.EndsWith("/v1beta", StringComparison.Ordinal) && !root.EndsWith("/v1", StringComparison.Ordinal)) root += "/v1beta";
            Dictionary<string, object> body = new Dictionary<string, object>
            {
                ["systemInstruction"] = new Dictionary<string, object> { ["parts"] = new List<object> { new Dictionary<string, object> { ["text"] = system } } },
                ["contents"] = new List<object> { new Dictionary<string, object> { ["role"] = "user", ["parts"] = new List<object> { new Dictionary<string, object> { ["text"] = user } } } },
                ["tools"] = new List<object> { new Dictionary<string, object> { ["google_search"] = new Dictionary<string, object>() } },
                ["generationConfig"] = new Dictionary<string, object> { ["maxOutputTokens"] = model.Endpoint.MaxTokens }
            };
            HostedSearchReply reply = new HostedSearchReply();
            Dictionary<string, string> headers = new Dictionary<string, string> { ["x-goog-api-key"] = apiKey };
            List<SearchHit> chunks = new List<SearchHit>();
            using (JsonDocument? doc = await PostAsync(root + "/models/" + Uri.EscapeDataString(name) + ":generateContent", headers, body, model.Endpoint.TimeoutMs, reply, token).ConfigureAwait(false))
            {
                if (doc == null) return reply;
                if (doc.RootElement.TryGetProperty("usageMetadata", out JsonElement usage))
                {
                    int thoughts = Number(usage, "thoughtsTokenCount");
                    reply.Usage = new TokenUsage
                    {
                        PromptTokens = Number(usage, "promptTokenCount") + Number(usage, "toolUsePromptTokenCount"), CompletionTokens = Number(usage, "candidatesTokenCount") + thoughts,
                        CachedPromptTokens = Number(usage, "cachedContentTokenCount"), ReasoningTokens = thoughts
                    };
                }

                StringBuilder text = new StringBuilder();
                foreach (JsonElement candidate in Items(doc.RootElement, "candidates").Take(1))
                {
                    reply.FinishReason = Text(candidate, "finishReason");
                    if (candidate.TryGetProperty("content", out JsonElement content))
                    {
                        foreach (JsonElement part in Items(content, "parts"))
                        {
                            if (!part.TryGetProperty("thought", out JsonElement thought) || thought.ValueKind != JsonValueKind.True) text.Append(Text(part, "text"));
                        }
                    }

                    if (!candidate.TryGetProperty("groundingMetadata", out JsonElement grounding)) continue;
                    reply.SearchCount = Items(grounding, "webSearchQueries").Count;
                    foreach (JsonElement chunk in Items(grounding, "groundingChunks"))
                    {
                        if (!chunk.TryGetProperty("web", out JsonElement web)) continue;
                        string? uri = Text(web, "uri");
                        if (uri != null) chunks.Add(new SearchHit { Url = uri, Title = Text(web, "title") ?? String.Empty });
                    }
                }

                reply.Text = text.ToString();
            }

            // Google reports its sources as redirect links; follow one hop to learn the page each one stands for.
            SearchHit?[] resolved = await Task.WhenAll(chunks.Select(c => FollowAsync(c, token))).ConfigureAwait(false);
            foreach (SearchHit? hit in resolved)
            {
                if (hit != null) reply.Sources.Add(hit);
            }

            if (chunks.Count > 0) reply.SearchCount = Math.Max(1, reply.SearchCount);
            return reply;
        }

        private async Task<SearchHit?> FollowAsync(SearchHit hit, CancellationToken token)
        {
            if (!hit.Url.Contains("/grounding-api-redirect/", StringComparison.Ordinal)) return hit;
            try
            {
                using (CancellationTokenSource limit = CancellationTokenSource.CreateLinkedTokenSource(token))
                {
                    limit.CancelAfter(TimeSpan.FromSeconds(10));
                    using (HttpRequestMessage request = new HttpRequestMessage(HttpMethod.Get, hit.Url))
                    {
                        using (HttpResponseMessage response = await _Factory.Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, limit.Token).ConfigureAwait(false))
                        {
                            Uri? location = response.Headers.Location;
                            if (location == null || !location.IsAbsoluteUri) return null;
                            return new SearchHit { Url = location.ToString(), Title = hit.Title };
                        }
                    }
                }
            }
            catch (Exception ex) when (ex is HttpRequestException || (ex is OperationCanceledException && !token.IsCancellationRequested))
            {
                return null;
            }
        }

        private async Task<JsonDocument?> PostAsync(string url, Dictionary<string, string> headers, Dictionary<string, object> body, int timeoutMs, HostedSearchReply reply, CancellationToken token)
        {
            using (CancellationTokenSource limit = CancellationTokenSource.CreateLinkedTokenSource(token))
            {
                limit.CancelAfter(timeoutMs);
                using (HttpRequestMessage request = new HttpRequestMessage(HttpMethod.Post, url))
                {
                    foreach (KeyValuePair<string, string> h in headers) request.Headers.TryAddWithoutValidation(h.Key, h.Value);
                    request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
                    using (HttpResponseMessage response = await _Factory.Http.SendAsync(request, limit.Token).ConfigureAwait(false))
                    {
                        string json = await response.Content.ReadAsStringAsync(limit.Token).ConfigureAwait(false);
                        reply.StatusCode = (int)response.StatusCode;
                        reply.Success = response.IsSuccessStatusCode;
                        try
                        {
                            JsonDocument doc = JsonDocument.Parse(json);
                            if (reply.Success) return doc;
                            using (doc)
                            {
                                reply.Error = doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("error", out JsonElement error) ? Text(error, "message") : null;
                            }
                        }
                        catch (JsonException)
                        {
                            reply.Success = false;
                            reply.Error = "the provider did not answer with JSON";
                        }

                        reply.Error ??= "the provider answered " + reply.StatusCode;
                        return null;
                    }
                }
            }
        }

        private static string Base(ModelEndpoint endpoint, string fallback)
        {
            return String.IsNullOrWhiteSpace(endpoint.Endpoint) ? fallback : endpoint.Endpoint.Trim();
        }

        private static string Require(string? apiKey, ModelEndpoint endpoint)
        {
            if (String.IsNullOrWhiteSpace(apiKey)) throw new ArgumentException("Endpoint " + endpoint.Name + " (" + endpoint.Provider + ") needs an API key. Add one on the Setup page.");
            return apiKey;
        }

        private static ReasoningEffort Effort(ReasoningEffortEnum? effort)
        {
            // Hosted web search is refused at the lowest efforts, and a lookup gains nothing from the highest.
            switch (effort)
            {
                case ReasoningEffortEnum.Medium: return ReasoningEffort.Medium;
                case ReasoningEffortEnum.High:
                case ReasoningEffortEnum.XHigh:
                case ReasoningEffortEnum.Max: return ReasoningEffort.High;
                default: return ReasoningEffort.Low;
            }
        }

        private static string? AnthropicEffort(ReasoningEffortEnum? effort)
        {
            if (!effort.HasValue) return null;
            switch (effort.Value)
            {
                case ReasoningEffortEnum.Medium: return "medium";
                case ReasoningEffortEnum.High:
                case ReasoningEffortEnum.XHigh:
                case ReasoningEffortEnum.Max: return "high";
                default: return "low";
            }
        }

        private static List<JsonElement> Items(JsonElement parent, string name)
        {
            if (parent.ValueKind != JsonValueKind.Object || !parent.TryGetProperty(name, out JsonElement list) || list.ValueKind != JsonValueKind.Array) return new List<JsonElement>();
            return list.EnumerateArray().ToList();
        }

        private static string? Text(JsonElement parent, string name)
        {
            return parent.ValueKind == JsonValueKind.Object && parent.TryGetProperty(name, out JsonElement v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        }

        private static int Number(JsonElement parent, string name)
        {
            return parent.ValueKind == JsonValueKind.Object && parent.TryGetProperty(name, out JsonElement v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out int n) ? n : 0;
        }

        #endregion
    }
}
