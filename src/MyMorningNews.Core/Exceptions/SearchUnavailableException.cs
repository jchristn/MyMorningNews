namespace MyMorningNews.Core.Exceptions
{
    using System;
    using System.Net.Http;

    /// <summary>
    /// A search provider answered but could not search: for example SearXNG returned no results because every upstream
    /// engine was rate limited, blocked by a CAPTCHA, or timed out. Derives from <see cref="HttpRequestException"/> so
    /// the search service records the query as failed instead of as an empty result.
    /// </summary>
    public class SearchUnavailableException : HttpRequestException
    {
        /// <summary>
        /// Create the exception.
        /// </summary>
        /// <param name="message">Message naming the unavailable engines.</param>
        public SearchUnavailableException(string message) : base(message)
        {
        }
    }
}
