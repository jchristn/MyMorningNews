namespace MyMorningNews.Core.Search
{
    using System;
    using MyMorningNews.Core.Enums;
    using MyMorningNews.Core.Models;
    using MyMorningNews.Core.Services;

    /// <summary>
    /// A model endpoint standing in as a search provider because the WebSearch role is assigned to it. Never stored: its
    /// identifier is the model endpoint's, and its kind is HostedModelWebSearch.
    /// </summary>
    public class HostedSearchProvider : SearchProvider
    {
        /// <summary>
        /// Resolved endpoint, model, and reasoning effort that run the searches.
        /// </summary>
        public ResolvedModel Model { get; }

        /// <summary>
        /// Instantiate.
        /// </summary>
        /// <param name="model">Resolved model.</param>
        /// <exception cref="ArgumentNullException">model is null.</exception>
        public HostedSearchProvider(ResolvedModel model)
        {
            Model = model ?? throw new ArgumentNullException(nameof(model));
            Id = model.Endpoint.Id;
            TenantId = model.Endpoint.TenantId;
            Name = model.Endpoint.Name;
            Kind = SearchProviderKindEnum.HostedModelWebSearch;
            IsDefault = true;
            MaxResults = 20;
        }
    }
}
