namespace MyMorningNews.Core.Helpers
{
    using MyMorningNews.Core.Enums;

    /// <summary>
    /// Which model providers can search the web with their own hosted tool or agent CLI.
    /// </summary>
    public static class WebSearchSupport
    {
        /// <summary>
        /// Whether a provider can serve the WebSearch role. Ollama, Ollama Cloud, OpenAI-compatible servers, and Mux have no
        /// web search of their own, so a search provider has to serve the role instead.
        /// </summary>
        /// <param name="provider">Provider.</param>
        /// <returns>True when supported.</returns>
        public static bool Supports(ModelProviderEnum provider)
        {
            switch (provider)
            {
                case ModelProviderEnum.OpenAi:
                case ModelProviderEnum.XAi:
                case ModelProviderEnum.Anthropic:
                case ModelProviderEnum.Gemini:
                case ModelProviderEnum.ClaudeCode:
                case ModelProviderEnum.Codex:
                case ModelProviderEnum.GeminiCli:
                    return true;
                default:
                    return false;
            }
        }
    }
}
