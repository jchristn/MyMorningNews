namespace MyMorningNews.Core.Requests
{
    using System;
    using System.Collections.Generic;
    using MyMorningNews.Core.Enums;

    /// <summary>
    /// Assign a task role to a model endpoint, or the WebSearch role to a model endpoint or a search provider.
    /// </summary>
    public class ModelAssignmentUpsertRequest
    {
        /// <summary>
        /// Task role.
        /// </summary>
        public ModelTaskEnum Task { get; set; } = ModelTaskEnum.Synthesis;

        /// <summary>
        /// Topic override; null for the tenant default.
        /// </summary>
        public string? TopicId { get; set; } = null;

        /// <summary>
        /// Model endpoint. Required unless searchProviderId is given.
        /// </summary>
        public string? ModelEndpointId { get; set; } = null;

        /// <summary>
        /// Search provider, for the WebSearch role only. Give this or modelEndpointId, not both.
        /// </summary>
        public string? SearchProviderId { get; set; } = null;

        /// <summary>
        /// Model name override.
        /// </summary>
        public string? ModelOverride { get; set; } = null;

        /// <summary>
        /// Reasoning effort.
        /// </summary>
        public ReasoningEffortEnum? ReasoningEffort { get; set; } = null;
    }
}
