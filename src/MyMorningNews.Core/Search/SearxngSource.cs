namespace MyMorningNews.Core.Search
{
    using System;
    using System.Collections.Generic;
    using System.Globalization;
    using System.Net;
    using System.Net.Http;
    using System.Text.Json;
    using System.Threading;
    using System.Threading.Tasks;
    using MyMorningNews.Core.Enums;
    using MyMorningNews.Core.Exceptions;
    using MyMorningNews.Core.Models;
    using MyMorningNews.Core.Settings;

    /// <summary>
    /// SearXNG metasearch (the bundled, keyless default) through its JSON API. Requests are throttled across the
    /// instance (SearchSettings.SearxngMaxConcurrent and SearxngMinIntervalMs) because SearXNG scrapes public engines
    /// that block bursts. An empty answer while SearXNG reports unresponsive engines throws
    /// <see cref="SearchUnavailableException"/> instead of passing for "nothing found".
    /// Thread safety: safe for concurrent use.
    /// </summary>
    public class SearxngSource : HttpSearchSourceBase, ISearchSource
    {
        /// <inheritdoc />
        public SearchProviderKindEnum Kind
        {
            get { return SearchProviderKindEnum.Searxng; }
        }

        /// <summary>
        /// Instantiate.
        /// </summary>
        /// <param name="http">Shared HTTP client.</param>
        /// <param name="settings">Search settings.</param>
        public SearxngSource(HttpClient http, SearchSettings settings) : base(http, settings)
        {
        }

        private readonly object _ScheduleLock = new object();
        private int _InFlight = 0;
        private DateTime _NextStartUtc = DateTime.MinValue;

        /// <inheritdoc />
        public async Task<List<SearchHit>> SearchAsync(SearchProvider provider, string? apiKey, ResearchSearchRequest request, CancellationToken token)
        {
            ArgumentNullException.ThrowIfNull(provider);
            ArgumentNullException.ThrowIfNull(request);
            string baseUrl = String.IsNullOrWhiteSpace(provider.Endpoint) ? Settings.SearxngUrl : provider.Endpoint;
            string body = await ThrottledGetAsync(provider, Combine(baseUrl, "search?format=json&pageno=1&q=" + WebUtility.UrlEncode(request.Query)), token).ConfigureAwait(false);
            List<SearchHit> hits = new List<SearchHit>();
            using (JsonDocument doc = JsonDocument.Parse(body))
            {
                bool hasResults = doc.RootElement.TryGetProperty("results", out JsonElement results) && results.ValueKind == JsonValueKind.Array;
                if (!hasResults || results.GetArrayLength() == 0)
                {
                    string? unavailable = Unresponsive(doc.RootElement);
                    if (unavailable != null) throw new SearchUnavailableException("SearXNG returned no results because its engines are unavailable: " + unavailable + ".");
                    return hits;
                }

                foreach (JsonElement r in results.EnumerateArray())
                {
                    string url = Str(r, "url");
                    if (url.Length == 0) continue;
                    DateTime? published = null;
                    string date = Str(r, "publishedDate");
                    if (date.Length > 0 && DateTime.TryParse(date, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out DateTime d)) published = d;
                    hits.Add(new SearchHit
                    {
                        Url = url,
                        Title = Str(r, "title"),
                        Snippet = Str(r, "content").Length == 0 ? null : Str(r, "content"),
                        PublishedUtc = published,
                        Score = r.TryGetProperty("score", out JsonElement sc) && sc.ValueKind == JsonValueKind.Number ? sc.GetDouble() : null,
                        Rank = hits.Count + 1,
                        Provider = Kind.ToString()
                    });
                    if (hits.Count >= request.MaxResults) break;
                }
            }

            return hits;
        }

        private async Task<string> ThrottledGetAsync(SearchProvider provider, string url, CancellationToken token)
        {
            while (true)
            {
                token.ThrowIfCancellationRequested();
                TimeSpan wait = TimeSpan.Zero;
                bool claimed = false;
                lock (_ScheduleLock)
                {
                    DateTime now = DateTime.UtcNow;
                    if (_InFlight < Settings.SearxngMaxConcurrent && now >= _NextStartUtc)
                    {
                        _InFlight++;
                        _NextStartUtc = now.AddMilliseconds(Settings.SearxngMinIntervalMs);
                        claimed = true;
                    }
                    else
                    {
                        wait = now < _NextStartUtc ? _NextStartUtc - now : TimeSpan.FromMilliseconds(50);
                    }
                }

                if (claimed) break;
                await Task.Delay(wait, token).ConfigureAwait(false);
            }

            try
            {
                return await GetTextAsync(provider, url, token).ConfigureAwait(false);
            }
            finally
            {
                lock (_ScheduleLock) _InFlight--;
            }
        }

        private static string? Unresponsive(JsonElement root)
        {
            if (!root.TryGetProperty("unresponsive_engines", out JsonElement engines) || engines.ValueKind != JsonValueKind.Array || engines.GetArrayLength() == 0) return null;
            List<string> names = new List<string>();
            foreach (JsonElement e in engines.EnumerateArray())
            {
                if (e.ValueKind == JsonValueKind.Array && e.GetArrayLength() > 0)
                {
                    string name = e[0].ValueKind == JsonValueKind.String ? e[0].GetString() ?? String.Empty : String.Empty;
                    string reason = e.GetArrayLength() > 1 && e[1].ValueKind == JsonValueKind.String ? e[1].GetString() ?? String.Empty : String.Empty;
                    if (name.Length > 0) names.Add(reason.Length > 0 ? name + " (" + reason + ")" : name);
                }
                else if (e.ValueKind == JsonValueKind.String && !String.IsNullOrEmpty(e.GetString()))
                {
                    names.Add(e.GetString()!);
                }
            }

            return names.Count == 0 ? null : String.Join(", ", names);
        }

        private static string Str(JsonElement e, string name)
        {
            return e.TryGetProperty(name, out JsonElement v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? String.Empty).Trim() : String.Empty;
        }
    }
}
