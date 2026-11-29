// GENERATED from semantic/policies/confidence.yaml by scripts/sync-policies.mjs. Do not edit.
export type ConfidenceRule = { description: string; delta?: number; cap?: number; block?: boolean; per?: string };
export const CONFIDENCE = {
  "version": 1,
  "start": 100,
  "bands": {
    "high": 90,
    "medium": 70
  },
  "blockedScoreCap": 69,
  "rules": {
    "amount_not_in_database": {
      "description": "A dollar amount the answer states does not match any database value for the customers and findings it discusses.",
      "block": true
    },
    "ui_figure_differs_from_database": {
      "description": "A figure the answer read from the UI (a snapshot) differs from the database value for the same field.",
      "delta": -40,
      "per": "answer"
    },
    "claim_without_valid_citation": {
      "description": "A claim (a line that states a figure or fact) has no cited row or document ID that exists in the database and belongs to the customer discussed.",
      "delta": -15,
      "per": "claim"
    },
    "missing_contract_citation": {
      "description": "A claim depends on contract terms but no contract document with a file and page is cited.",
      "delta": -15,
      "per": "answer"
    },
    "needs_info_or_unassigned": {
      "description": "The customer has a Needs-info finding, or the answer touches the unassigned workspace (or discusses all customers, which include them).",
      "cap": 75
    },
    "not_latest_run": {
      "description": "The UI snapshots the answer was read from are not from the latest run.",
      "delta": -20,
      "per": "answer"
    },
    "recomputation_disagrees": {
      "description": "Recomputing the expected usage charge from clean usage records and the contract terms disagrees with the database view.",
      "delta": -40,
      "per": "answer"
    },
    "units_not_in_database": {
      "description": "A run count the answer states does not match any database value for the customers and findings it discusses.",
      "block": true
    },
    "date_not_in_database": {
      "description": "A date the answer states does not appear in the database rows for the customers and findings it discusses.",
      "delta": -15,
      "per": "date"
    },
    "database_unavailable": {
      "description": "The read-only database connection is not configured or failed, so nothing could be cross-referenced.",
      "cap": 60
    }
  },
  "modelMayLower": true,
  "modelMayRaise": false
} as const as { version: number; start: number; bands: { high: number; medium: number }; blockedScoreCap: number; rules: Record<string, ConfidenceRule>; modelMayLower: boolean; modelMayRaise: boolean };
