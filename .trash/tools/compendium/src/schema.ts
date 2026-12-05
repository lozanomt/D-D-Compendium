export type Metadata = Record<string, unknown>;
export interface Source {
  sourceId: string;
  name: string;
  edition?: string;
  category?: string;
  installed: boolean;
  manifestPath: string;
  documentPath?: string;
  pdfPath?: string;
  metadata?: Metadata;
}
export interface SourceRegistry {
  schemaVersion: number;
  sources: Source[];
}
export interface SourceProfile {
  displayMode: "primary-only" | "all-enabled";
  sources: { sourceId: string; enabled: boolean; priority: number }[];
}
export interface Entity {
  entityId: string;
  entityType: string;
  name: string;
  markdownPath: string;
  sourceIds: string[];
  versionIds: string[];
  tags?: string[];
  metadata: Metadata;
}
export interface SourceVersion {
  versionId: string;
  entityId: string;
  sourceId: string;
  blockIds: string[];
  metadata?: Metadata;
}
export interface ContentBlock {
  blockId: string;
  versionId: string;
  sourceId: string;
  type: string;
  schemaVersion: number;
  raw: string;
  start: number;
  end: number;
  sourcePage?: number;
  sourceSection?: string;
  reviewStatus?: string;
  metadata: Metadata;
}
export interface Component {
  componentId: string;
  versionId: string;
  blockId: string;
  componentType: string;
  name?: string;
  data: Metadata;
  provenance: { sourceId: string; sourcePage?: number; markdownPath: string };
}
export interface EntityRelationship {
  relationshipId: string;
  sourceEntityId: string;
  targetEntityId?: string;
  relationshipType: string;
  sourceVersionId?: string;
  sourceComponentId?: string;
  metadata: Metadata;
}
export interface EntityInstance {
  instanceId: string;
  entityId: string;
  versionId?: string;
  campaignId: string;
  overrides: Metadata;
}
export interface Diagnostic {
  file: string;
  message: string;
  severity: "review" | "error";
}
export interface ValidationResult {
  diagnostics: Diagnostic[];
}
export interface ParsingResult<T> {
  value: T;
  status: "parsed" | "partial";
  raw: string;
}
