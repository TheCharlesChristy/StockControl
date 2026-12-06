import { createChecksummedMigration, type CanonicalMigrationDefinition } from "./integrity";

export const receiptReviewSuggestionsMigrationDefinition = Object.freeze({
  name: "0015_receipt_review_suggestions",
  version: 15,
  upStatements: Object.freeze([
    "alter table stockcontrol.stock_recognition_sessions add column review_suggestion jsonb",
  ]),
  downStatements: Object.freeze([
    "alter table stockcontrol.stock_recognition_sessions drop column review_suggestion",
  ]),
}) satisfies CanonicalMigrationDefinition;

export const {
  migration: receiptReviewSuggestionsMigration,
  descriptor: receiptReviewSuggestionsMigrationIntegrity,
} = createChecksummedMigration(receiptReviewSuggestionsMigrationDefinition);
