// What Codex's app server is asked and answers, for the calls the harness makes:
// `codex app-server generate-ts` of codex-cli 0.177.3, each type as it wrote it.
// Written by `npm run codex-types`: run it again rather than editing this.

export type InitializeParams = { clientInfo: ClientInfo, capabilities: InitializeCapabilities | null, };

export type ClientInfo = { name: string, title: string | null, version: string, };

/**
 * Client-declared capabilities negotiated during initialize.
 */
export type InitializeCapabilities = {
    /**
     * Present `humanCommand` approvals to a person and return only a one-time decision.
     * Requires `experimentalApi`. Pending requests can be replayed to compatible clients.
     */
    requiredHumanApproval?: boolean,
    /**
     * Use explicit gateway OAuth login instead of automatic browser authorization.
     * Applies to this app-server's gateway runtime; later connections cannot undo it.
     */
    explicitGatewayOauth?: boolean,
    /**
     * Opt into receiving experimental API methods and fields.
     */
    experimentalApi: boolean,
    /**
     * Opt into `attestation/generate` requests for upstream `x-oai-attestation`.
     */
    requestAttestation: boolean,
    /**
     * Legacy opt-in for the `openai/form` MCP extension.
     *
     * New clients should declare `openai/form` in [`Self::extensions`].
     */
    mcpServerOpenaiFormElicitation?: boolean,
    /**
     * Exact notification method names that should be suppressed for this
     * connection (for example `thread/started`).
     */
    optOutNotificationMethods?: Array<string> | null,
    /**
     * MCP extension settings declared by the app-server client.
     */
    extensions?: { [key in string]?: JsonValue } | null,
};

export type JsonValue = number | string | boolean | Array<JsonValue> | { [key in string]?: JsonValue } | null;

export type InitializeResponse = {
    userAgent: string,
    /**
     * Absolute path to the server's $CODEX_HOME directory.
     */
    codexHome: AbsolutePathBuf,
    /**
     * Platform family for the running app-server target, for example
     * `"unix"` or `"windows"`.
     */
    platformFamily: string,
    /**
     * Operating system for the running app-server target, for example
     * `"macos"`, `"linux"`, or `"windows"`.
     */
    platformOs: string,
};

/**
 * A path that is guaranteed to be absolute and normalized (though it is not
 * guaranteed to be canonicalized or exist on the filesystem).
 *
 * IMPORTANT: When deserializing an `AbsolutePathBuf`, a base path must be set
 * using [AbsolutePathBufGuard::new]. If no base path is set, the
 * deserialization will fail unless the path being deserialized is already
 * absolute.
 */
export type AbsolutePathBuf = string;

export type GetAccountParams = {
    /**
     * When `true`, requests a proactive token refresh before returning.
     *
     * In managed auth mode this triggers the normal refresh-token flow. In
     * external auth mode this flag is ignored. Clients should refresh tokens
     * themselves and call `account/login/start` with `chatgptAuthTokens`.
     */
    refreshToken?: boolean,
};

export type GetAccountResponse = {
    account: Account | null, /**
     * ChatGPT user ID belonging to this account response, when available.
     */
    userId: string | null, requiresOpenaiAuth: boolean
};

export type Account = { "type": "apiKey", } | {
    "type": "chatgpt", email: string | null, planType: PlanType,
    /**
     * Display name of the selected ChatGPT workspace, when available.
     */
    workspaceName: string | null,
} | { "type": "amazonBedrock", usesCodexManagedCredentials: boolean, } | { "type": "gcp", };

export type PlanType =
    "free"
    | "go"
    | "plus"
    | "pro"
    | "prolite"
    | "promax"
    | "team"
    | "self_serve_business_prolite"
    | "self_serve_business_usage_based"
    | "business"
    | "ent26"
    | "hc_consumption"
    | "law"
    | "finserv"
    | "enterprise_cbp_automation"
    | "enterprise_cbp_usage_based"
    | "enterprise"
    | "edu"
    | "edu_plus"
    | "edu_pro"
    | "sci"
    | "sci_plus"
    | "unknown";

/**
 * Provider selection and client capabilities for an account rate-limit read.
 */
export type GetAccountRateLimitsParams = {
    /**
     * Use the loaded thread's provider for this account-wide read. Omit for the default provider.
     */
    threadId?: string | null,
    /**
     * The client supports automatic Luna Reserve fallback. For eligible ChatGPT CLI users,
     * allow the backend to record experiment exposure after ordinary usage is blocked.
     */
    supportsLunaReserve?: boolean,
    /**
     * Skip the separate reset-credit detail lookup for background usage polls. The usage
     * response still includes the available count; omitted/false preserves detailed reads.
     */
    excludeResetCreditDetails?: boolean,
};

export type GetAccountRateLimitsResponse = {
    /**
     * Backend permission for ordinary included usage, validated against the active account.
     * Null means unavailable; clients must not infer recovery from percentages or reset times.
     */
    ordinaryUsageAllowed: boolean | null,
    /**
     * Backward-compatible single-bucket view; mirrors the historical payload.
     */
    rateLimits: RateLimitSnapshot,
    /**
     * Multi-bucket view keyed by metered `limit_id` (for example, `codex`).
     */
    rateLimitsByLimitId: { [key in string]?: RateLimitSnapshot } | null,
    rateLimitResetCredits: RateLimitResetCreditsSummary | null,
    /**
     * Account associated with this usage snapshot, when supplied by the backend.
     */
    accountId: string | null,
    /**
     * Optional backend-owned banner from the same usage read. Its nested keys retain the
     * backend's snake_case contract; an absent banner leaves the client's existing UI unchanged.
     */
    rateLimitUpsell: JsonValue | null,
};

export type RateLimitResetCreditsSummary = {
    availableCount: bigint,
    /**
     * Detail rows for available reset credits, when the backend provides them.
     *
     * `null` means only `availableCount` is known, while an empty array means details were fetched
     * and no available credits were returned. The backend may cap this list, so its length can be
     * less than `availableCount`.
     */
    credits: Array<RateLimitResetCredit> | null,
};

export type RateLimitResetCredit = {
    /**
     * Opaque backend identifier for this reset credit.
     */
    id: string, resetType: RateLimitResetType, status: RateLimitResetCreditStatus,
    /**
     * Unix timestamp in seconds when the credit was granted.
     */
    grantedAt: number,
    /**
     * Unix timestamp in seconds when the credit expires, or `null` if it does not expire.
     */
    expiresAt: number | null,
    /**
     * Backend-provided display title for this credit, or `null` when unavailable.
     */
    title: string | null,
    /**
     * Backend-provided display description for this credit, or `null` when unavailable.
     */
    description: string | null,
};

export type RateLimitResetCreditStatus = "available" | "redeeming" | "redeemed" | "unknown";

export type RateLimitResetType = "codexRateLimits" | "unknown";

export type RateLimitSnapshot = {
    limitId: string | null,
    limitName: string | null,
    /**
     * Normal model whose display name and reasoning options describe this quota alias.
     */
    normalModelSlug: string | null,
    primary: RateLimitWindow | null,
    secondary: RateLimitWindow | null,
    credits: CreditsSnapshot | null,
    individualLimit: SpendControlLimitSnapshot | null,
    /**
     * Backend-reported spend-control state. `None` is unavailable, not a sparse-update recovery.
     */
    spendControlReached: boolean | null,
    planType: PlanType | null,
    rateLimitReachedType: RateLimitReachedType | null,
};

export type CreditsSnapshot = { hasCredits: boolean, unlimited: boolean, balance: string | null, };

export type RateLimitReachedType =
    "rate_limit_reached"
    | "workspace_owner_credits_depleted"
    | "workspace_member_credits_depleted"
    | "workspace_owner_usage_limit_reached"
    | "workspace_member_usage_limit_reached";

export type RateLimitWindow = { usedPercent: number, windowDurationMins: number | null, resetsAt: number | null, };

export type SpendControlLimitSnapshot = {
    /**
     * Unit of `used` and any numeric `limit`. Older servers omit this for credits.
     */
    unit: SpendControlUnit,
    /**
     * Decimal amount, or "unlimited" when the provider has no spend cap.
     */
    limit: string, used: string,
    /**
     * For an unlimited cap this is 100 for compatibility. Ignore it for display and warnings.
     */
    remainingPercent: number, resetsAt: number,
};

export type SpendControlUnit = "credit" | "usd";

export type ModelListParams = {
    /**
     * List models for this configured provider instead of the app-server default.
     */
    modelProvider?: string | null,
    /**
     * Opaque pagination cursor returned by a previous call.
     */
    cursor?: string | null,
    /**
     * Optional page size; defaults to a reasonable server-side value.
     */
    limit?: number | null,
    /**
     * When true, include models that are hidden from the default picker list.
     */
    includeHidden?: boolean | null,
};

export type ModelListResponse = {
    data: Array<Model>,
    /**
     * Opaque cursor to pass to the next call to continue after the last item.
     * If None, there are no more items to return.
     */
    nextCursor: string | null,
};

export type Model = {
    id: string,
    model: string,
    upgrade: string | null,
    upgradeInfo: ModelUpgradeInfo | null,
    availabilityNux: ModelAvailabilityNux | null,
    displayName: string,
    description: string,
    modelSpecialty: string | null,
    hidden: boolean,
    supportedReasoningEfforts: Array<ReasoningEffortOption>,
    defaultReasoningEffort: ReasoningEffort,
    inputModalities: Array<InputModality>,
    /**
     * @deprecated Always false; models no longer support personality selection.
     */
    supportsPersonality: boolean,
    /**
     * Multi-agent runtime declared by this model, when available.
     */
    multiAgentVersion: MultiAgentVersion | null,
    /**
     * Deprecated: use `serviceTiers` instead.
     */
    additionalSpeedTiers: Array<string>,
    serviceTiers: Array<ModelServiceTier>,
    /**
     * Catalog default service tier id for this model, when one is configured.
     */
    defaultServiceTier: string | null,
    /**
     * Null when the catalog does not provide access-program metadata.
     */
    availableAccessPrograms: ModelAccessPrograms | null,
    isDefault: boolean,
};

/**
 * Canonical user-input modality tags advertised by a model.
 */
export type InputModality = "text" | "image" | "audio";

/**
 * See https://platform.openai.com/docs/guides/reasoning?api-mode=responses#get-started-with-reasoning
 */
export type ReasoningEffort = string;

/**
 * Caller-specific access programs and Daybreak availability from model discovery.
 */
export type ModelAccessPrograms = {
    /**
     * Accepted explicit selections.
     */
    cyber: Array<CyberAccessProgram>,
    /**
     * Server-resolved Daybreak availability for this caller and model.
     */
    daybreakAvailability: DaybreakAvailability,
};

/**
 * Requested cyber treatment for an OpenAI model turn.
 * Authorization and model-tier restrictions remain server-owned.
 */
export type CyberAccessProgram = "standard" | "daybreakBlue" | "daybreakRed";

/**
 * Server-resolved Daybreak availability for this caller and model.
 */
export type DaybreakAvailability = "available" | "enrollmentRequired" | "unavailableForModel" | "default";

export type ModelAvailabilityNux = { message: string, };

export type ModelServiceTier = { id: string, name: string, description: string, };

export type ModelUpgradeInfo = {
    model: string, upgradeCopy: string | null, modelLink: string | null, migrationMarkdown: string | null,
    /**
     * Informational Unix timestamp for this upgrade's scheduled retirement, if known.
     */
    retirementAt: number | null,
};

/**
 * Multi-agent runtime supported by a model.
 */
export type MultiAgentVersion = "disabled" | "v1" | "v2";

export type ReasoningEffortOption = { reasoningEffort: ReasoningEffort, description: string, };
