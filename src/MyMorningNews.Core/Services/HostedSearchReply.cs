namespace MyMorningNews.Core.Services
{
    using System.Collections.Generic;
    using MyMorningNews.Core.Search;
    using PolyPrompt.Models;

    /// <summary>
    /// What a provider answered to one hosted web search call.
    /// </summary>
    public class HostedSearchReply
    {
        /// <summary>
        /// Whether the provider answered without an error.
        /// </summary>
        public bool Success { get; set; } = false;

        /// <summary>
        /// Error message when it failed; null otherwise.
        /// </summary>
        public string? Error { get; set; } = null;

        /// <summary>
        /// HTTP status; null when unknown.
        /// </summary>
        public int? StatusCode { get; set; } = null;

        /// <summary>
        /// Model text.
        /// </summary>
        public string? Text { get; set; } = null;

        /// <summary>
        /// Finish reason; null when not reported.
        /// </summary>
        public string? FinishReason { get; set; } = null;

        /// <summary>
        /// Token usage; null when not reported.
        /// </summary>
        public TokenUsage? Usage { get; set; } = null;

        /// <summary>
        /// Number of web searches the model ran. Zero means it answered from memory.
        /// </summary>
        public int SearchCount { get; set; } = 0;

        /// <summary>
        /// Pages the provider reported finding or citing.
        /// </summary>
        public List<SearchHit> Sources { get; set; } = new List<SearchHit>();
    }
}
