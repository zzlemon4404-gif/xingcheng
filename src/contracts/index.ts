declare const module: { exports: Record<string, unknown> };

const runtime_VIEW_KEYS = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'] as const;
export declare const VIEW_KEYS: typeof runtime_VIEW_KEYS;
export type ViewKey = typeof VIEW_KEYS[number];

const runtime_ROUND_STATES = ['open', 'paused', 'completed', 'voided'] as const;
export declare const ROUND_STATES: typeof runtime_ROUND_STATES;
export type RoundState = typeof ROUND_STATES[number];
const runtime_COVERAGE_STATES = ['unseen', 'partial', 'complete', 'needs_review'] as const;
export declare const COVERAGE_STATES: typeof runtime_COVERAGE_STATES;
export type CoverageState = typeof COVERAGE_STATES[number];
const runtime_PRODUCT_KINDS = ['physical', 'service', 'unknown'] as const;
export declare const PRODUCT_KINDS: typeof runtime_PRODUCT_KINDS;
export type ProductKind = typeof PRODUCT_KINDS[number];

declare const scopeIdBrand: unique symbol;
declare const locationIdBrand: unique symbol;
export type ScopeId = string & { readonly [scopeIdBrand]: true };
export type LocationId = string & { readonly [locationIdBrand]: true };
export type EntityId = string;
export type Revision = number;
export type BookQtyMilli = number;
export type PhysicalQtyUnits = number;
export type MoneyCents = number;

const runtime_ERROR_CODES = [
  'VALIDATION', 'NOT_FOUND', 'CONFLICT', 'ROUND_LOCKED', 'OUT_OF_SCOPE',
  'DUPLICATE_SOURCE', 'IDEMPOTENCY_KEY_REUSED', 'STORAGE', 'PERMISSION', 'UNAVAILABLE'
] as const;
export declare const ERROR_CODES: typeof runtime_ERROR_CODES;
export type ErrorCode = typeof ERROR_CODES[number];

const runtime_COMMAND_NAMES = [
  'readModel', 'readRound', 'previewLedger', 'commitLedger', 'pauseRound', 'resumeRound', 'voidRound', 'scan', 'adjustCount',
  'transferLocation', 'recordMovement', 'updateProduct', 'updateCategory', 'updateNote', 'recordServiceCount',
  'createHold', 'resolveHold', 'reviewItem', 'resolveUnmatched', 'finishRound', 'adjustInventoryBalance', 'exportReport',
  'deleteArchive', 'reopenRound', 'resetOperationalData', 'createBackup', 'restoreBackup', 'editLedger', 'editPermission', 'skipLedgerIssue',
  'scanEntry', 'editScanEntry', 'deleteScanEntry', 'restoreScanEntry', 'deleteStrangerScans'
] as const;
const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
export declare const COMMAND_NAMES: typeof runtime_COMMAND_NAMES;
export type CommandName = typeof COMMAND_NAMES[number];
export type CommandMode = 'read' | 'mutation' | 'side-effect' | 'replacement';

const runtime_COMMAND_MODES = {
  readModel: 'read',
  readRound: 'read',
  previewLedger: 'read',
  commitLedger: 'mutation',
  pauseRound: 'mutation',
  resumeRound: 'mutation',
  voidRound: 'mutation',
  scan: 'mutation',
  adjustCount: 'mutation',
  transferLocation: 'mutation',
  recordMovement: 'mutation',
  updateProduct: 'mutation',
  updateCategory: 'mutation',
  updateNote: 'mutation',
  recordServiceCount: 'mutation',
  createHold: 'mutation',
  resolveHold: 'mutation',
  reviewItem: 'mutation',
  resolveUnmatched: 'mutation',
  finishRound: 'mutation',
  adjustInventoryBalance: 'mutation',
  exportReport: 'side-effect',
  deleteArchive: 'mutation',
  reopenRound: 'mutation',
  resetOperationalData: 'mutation',
  createBackup: 'side-effect',
  restoreBackup: 'replacement',
  editLedger: 'mutation',
  editPermission: 'mutation',
  skipLedgerIssue: 'mutation',
  scanEntry: 'mutation',
  editScanEntry: 'mutation',
  deleteScanEntry: 'mutation',
  restoreScanEntry: 'mutation', deleteStrangerScans: 'mutation'
} as const satisfies Record<CommandName, CommandMode>;
export declare const COMMAND_MODES: typeof runtime_COMMAND_MODES;

const runtime_IPC_CHANNELS = {
  readModel: 'shishu:readModel',
  readRound: 'shishu:readRound',
  previewLedger: 'shishu:previewLedger',
  commitLedger: 'shishu:commitLedger',
  pauseRound: 'shishu:pauseRound',
  resumeRound: 'shishu:resumeRound',
  voidRound: 'shishu:voidRound',
  scan: 'shishu:scan',
  adjustCount: 'shishu:adjustCount',
  transferLocation: 'shishu:transferLocation',
  recordMovement: 'shishu:recordMovement',
  updateProduct: 'shishu:updateProduct',
  updateCategory: 'shishu:updateCategory',
  updateNote: 'shishu:updateNote',
  recordServiceCount: 'shishu:recordServiceCount',
  createHold: 'shishu:createHold',
  resolveHold: 'shishu:resolveHold',
  reviewItem: 'shishu:reviewItem',
  resolveUnmatched: 'shishu:resolveUnmatched',
  finishRound: 'shishu:finishRound',
  adjustInventoryBalance: 'shishu:adjustInventoryBalance',
  exportReport: 'shishu:exportReport',
  deleteArchive: 'shishu:deleteArchive',
  reopenRound: 'shishu:reopenRound',
  resetOperationalData: 'shishu:resetOperationalData',
  createBackup: 'shishu:createBackup',
  restoreBackup: 'shishu:restoreBackup',
  editLedger: 'shishu:editLedger',
  editPermission: 'shishu:editPermission',
  skipLedgerIssue: 'shishu:skipLedgerIssue',
  scanEntry: 'shishu:scanEntry',
  editScanEntry: 'shishu:editScanEntry',
  deleteScanEntry: 'shishu:deleteScanEntry',
  restoreScanEntry: 'shishu:restoreScanEntry', deleteStrangerScans: 'shishu:deleteStrangerScans',
  onDataChanged: 'shishu:onDataChanged'
} as const satisfies Record<CommandName | 'onDataChanged', string>;
export declare const IPC_CHANNELS: typeof runtime_IPC_CHANNELS;

const runtime_AFFECTED_VIEWS_BY_COMMAND: Record<CommandName, readonly ViewKey[]> = {
  readModel: [], readRound: [], previewLedger: [],
  commitLedger: ['ledger', 'inventory', 'scan', 'reconcile', 'records', 'workbench'],
  pauseRound: ['workbench', 'scan', 'records'],
  resumeRound: ['workbench', 'scan', 'records'],
  voidRound: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  scan: ['scan', 'workbench', 'inventory', 'reconcile', 'records'],
  adjustCount: ['scan', 'workbench', 'inventory', 'reconcile', 'records'],
  transferLocation: ['inventory', 'scan', 'reconcile', 'records', 'workbench'],
  recordMovement: ['scan', 'inventory', 'reconcile', 'records', 'workbench'],
  updateProduct: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  updateCategory: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  updateNote: ['inventory', 'scan', 'reconcile', 'records'],
  recordServiceCount: ['scan', 'reconcile', 'records'],
  createHold: ['scan', 'inventory', 'reconcile', 'records'],
  resolveHold: ['scan', 'inventory', 'reconcile', 'records'],
  reviewItem: ['reconcile', 'records'],
  resolveUnmatched: ['inventory', 'scan', 'reconcile', 'records', 'workbench'],
  finishRound: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  adjustInventoryBalance: ['inventory', 'workbench', 'records'],
  deleteArchive: ['records'],
  reopenRound: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  resetOperationalData: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  exportReport: [], createBackup: [],
  restoreBackup: ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'],
  editLedger: ['ledger', 'inventory', 'scan', 'reconcile', 'records', 'workbench'],
  editPermission: [],
  skipLedgerIssue: ['ledger'],
  scanEntry: ['scan', 'reconcile', 'ledger', 'workbench'],
  editScanEntry: ['scan', 'reconcile', 'ledger'],
  deleteScanEntry: ['scan', 'reconcile'],
  restoreScanEntry: ['scan', 'reconcile'], deleteStrangerScans: ['scan', 'reconcile']
};
export declare const AFFECTED_VIEWS_BY_COMMAND: typeof runtime_AFFECTED_VIEWS_BY_COMMAND;

const runtime_REASON_CODE_BY_COMMAND: Record<CommandName, string> = {
  readModel: 'read_model', readRound: 'read_round', previewLedger: 'ledger_previewed',
  commitLedger: 'ledger_committed', pauseRound: 'round_paused', resumeRound: 'round_resumed',
  voidRound: 'round_voided', scan: 'count_scanned', adjustCount: 'count_adjusted',
  transferLocation: 'location_transferred',
  recordMovement: 'movement_recorded', updateProduct: 'product_updated',
  updateCategory: 'category_updated', updateNote: 'note_updated',
  recordServiceCount: 'service_count_recorded', createHold: 'hold_created',
  resolveHold: 'hold_resolved', reviewItem: 'item_reviewed', resolveUnmatched: 'unmatched_resolved',
  finishRound: 'round_finished', adjustInventoryBalance: 'inventory_balance_adjusted',
  exportReport: 'report_exported', deleteArchive: 'archive_deleted', reopenRound: 'round_reopened', resetOperationalData: 'operational_data_reset',
  createBackup: 'backup_created', restoreBackup: 'backup_restored',
  editLedger: 'ledger_edited', editPermission: 'permission_changed', skipLedgerIssue: 'ledger_issue_skipped',
  scanEntry: 'scan_entry_created', editScanEntry: 'scan_entry_edited',
  deleteScanEntry: 'scan_entry_deleted', restoreScanEntry: 'scan_entry_restored', deleteStrangerScans: 'stranger_scans_deleted'
};
export declare const REASON_CODE_BY_COMMAND: typeof runtime_REASON_CODE_BY_COMMAND;
const runtime_DATA_CHANGED_CHANNEL = runtime_IPC_CHANNELS.onDataChanged;
export declare const DATA_CHANGED_CHANNEL: typeof runtime_DATA_CHANGED_CHANNEL;

export interface CommandFailure {
  code: ErrorCode;
  message: string;
  field?: string;
  retryable: boolean;
}
export interface CommandSuccess<T> {
  ok: true;
  requestId: string | null;
  revision: Revision;
  affectedViews: ViewKey[];
  data: T;
}
export interface CommandRejected {
  ok: false;
  requestId: string | null;
  revision: Revision;
  affectedViews: [];
  error: CommandFailure;
}
export type CommandResult<T> = CommandSuccess<T> | CommandRejected;

export interface MutationRequest {
  requestId: string;
  expectedRevision: Revision;
}
export interface ReadModelRequest {
  view: ViewKey;
  requestId?: string;
  roundId?: EntityId;
  filters?: Record<string, string | number | boolean | string[] | undefined>;
}
export interface ReadRoundRequest { requestId?: string; roundId: EntityId; }
export interface ReadRoundData {
  roundId: EntityId;
  state: RoundState;
  archiveSnapshot?: RoundArchiveSnapshot;
  [key: string]: unknown;
}

export interface ProductAttributeSnapshot {
  productId: EntityId;
  skuCode: string | null;
  productName: string;
  brand: string | null;
  modelCode: string | null;
  color: string | null;
  size: string | null;
  specification: string | null;
  categoryId: EntityId | null;
  sourceCategory: string | null;
  productKind: ProductKind;
  isService: boolean;
  isActive: boolean;
  retailPriceCents: MoneyCents | null;
  costPriceCents: MoneyCents | null;
  retailPriceDecimal: string | null;
  costPriceDecimal: string | null;
  currencyCode: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  product_id?: EntityId;
  sku_code?: string | null;
  product_name?: string;
  model_code?: string | null;
  category_id?: EntityId | null;
  product_kind?: ProductKind;
  is_service?: 0 | 1;
  is_active?: 0 | 1;
  retail_price_cents?: MoneyCents | null;
  cost_price_cents?: MoneyCents | null;
  retail_price_decimal?: string | null;
  cost_price_decimal?: string | null;
  currency_code?: string | null;
  metadata_json?: string | null;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
}

export interface RoundArchiveEvent {
  eventId?: EntityId;
  roundId?: EntityId;
  productId?: EntityId | null;
  eventType?: string;
  requestId?: string;
  event_id?: EntityId;
  round_id?: EntityId;
  product_id?: EntityId | null;
  event_type?: string;
  request_id?: string;
  [key: string]: unknown;
}

export interface RoundArchiveEvents {
  countEvents: RoundArchiveEvent[];
  serviceEvents: RoundArchiveEvent[];
  businessEvents: RoundArchiveEvent[];
  reviewEvents: RoundArchiveEvent[];
  locationTransferEvents: RoundArchiveEvent[];
  noteEvents: RoundArchiveEvent[];
  inventoryBalanceEvents: RoundArchiveEvent[];
}

export interface ReadModelRoundSummary {
  roundId: EntityId;
  name: string;
  state: RoundState;
  startedAt: string;
  ledgerSnapshotId: EntityId;
  scopeType: string;
}

export interface ReadModelCore {
  view: ViewKey;
  round: ReadModelRoundSummary | null;
  summary: InventorySummary;
  products: ProductReadModel[];
  categories: Array<{ categoryId: EntityId; name: string; sortOrder: number }>;
  locations: Array<{ locationId: LocationId; name: string; locationType: string; sceneRef: string | null }>;
  availableScopes: ScopeReadModel[];
  coverageByLocation: LocationCoverageReadModel[];
  availableActions: string[];
  filtersApplied: Record<string, unknown>;
}

export interface RoundArchivePageSnapshot extends ReadModelCore {
  rows?: Array<Record<string, unknown> & { productId: EntityId }>;
  ledgerItems?: Record<EntityId, Record<string, unknown>>;
  previousActualInventory?: Record<EntityId, Record<string, unknown>>;
  postFinishActualInventory?: Record<EntityId, Record<string, unknown>>;
  countEvents?: RoundArchiveEvent[];
  serviceEvents?: RoundArchiveEvent[];
  businessEvents?: RoundArchiveEvent[];
  reviewEvents?: RoundArchiveEvent[];
  locationTransferEvents?: RoundArchiveEvent[];
  noteEvents?: RoundArchiveEvent[];
  inventoryBalanceEvents?: RoundArchiveEvent[];
  unknownScanEvents?: RoundArchiveEvent[];
  [key: string]: unknown;
}

export interface RoundArchiveSnapshot {
  snapshotVersion: 1;
  archiveId: EntityId;
  roundId: EntityId;
  finishedAt: string;
  ledgerSnapshotId: EntityId;
  pageSnapshots: Record<ViewKey, RoundArchivePageSnapshot>;
  productSnapshots: ProductAttributeSnapshot[];
  events: RoundArchiveEvents;
}

export interface ProductReadModel {
  productId: EntityId;
  productKind: ProductKind;
  productName: string;
  skuCode: string | null;
  barcode: string | null;
  categoryPath?: string | null;
  productAttributes?: ProductAttributeSnapshot;
  categoryId: EntityId | null;
  categoryName: string | null;
  ledgerQtyMilli: BookQtyMilli | null;
  expectedQtyMilli: BookQtyMilli | null;
  countedPhysicalUnits: PhysicalQtyUnits | null;
  actualPhysicalUnits: PhysicalQtyUnits | null;
  previousActualPhysicalUnits?: PhysicalQtyUnits | null;
  postFinishActualPhysicalUnits?: PhysicalQtyUnits | null;
  differenceQtyMilli: BookQtyMilli | null;
  retailPriceCents: MoneyCents | null;
  costPriceCents: MoneyCents | null;
  goodsType?: string | null;
  attribute?: string | null;
  memberPriceCents?: MoneyCents | null;
  note?: string | null;
  coverageState: CoverageState;
  reviewState: 'none' | 'pending' | 'approved' | 'rejected' | 'invalidated';
  reviewFingerprint: string;
  pendingReasons: string[];
  locationBreakdown: Array<{
    locationId: LocationId | null;
    locationName: string | null;
    physicalUnits: PhysicalQtyUnits;
    coverageState: CoverageState;
    isUnassigned: boolean;
  }>;
  allowedActions: string[];
}

export interface ScopeReadModel {
  scopeId: ScopeId;
  roundId: EntityId;
  label: string;
  scopeType: 'location' | 'category' | 'custom';
  status: 'queued' | 'open' | 'paused' | 'completed' | 'needs_review';
  locationId: LocationId | null;
  categoryId: EntityId | null;
}
export interface LocationCoverageReadModel {
  roundId: EntityId;
  productId: EntityId;
  scopeId: ScopeId | null;
  locationId: LocationId | null;
  coverageState: CoverageState;
  isUnassigned: boolean;
  verifiedComplete: boolean;
  physicalUnits: PhysicalQtyUnits;
}

export interface InventorySummary {
  totalSkus: number;
  physicalSkus: number;
  serviceSkus: number;
  unknownBarcodeEvents: number;
  completeSkuCount: number;
  partialSkuCount: number;
  unseenSkuCount: number;
  pendingSkuCount: number;
  ledgerQtyMilli: BookQtyMilli | null;
  completeCountPhysicalUnits: PhysicalQtyUnits;
  partialCountPhysicalUnits: PhysicalQtyUnits;
  unassignedPhysicalUnits: PhysicalQtyUnits;
  differenceQtyMilli: BookQtyMilli | null;
  retailDifferenceCents: MoneyCents | null;
  costDifferenceCents: MoneyCents | null;
  amountState: 'known' | 'partial' | 'pending';
  sourceRoundId?: EntityId | null;
  sourceRoundName?: string | null;
  sourceRoundDate?: string | null;
  sourceSyncedAt?: string | null;
  inventorySkuCount?: number;
  inventoryUnits?: number;
  retailValueCents?: MoneyCents | null;
  costValueCents?: MoneyCents | null;
  grossProfitCents?: MoneyCents | null;
  grossMarginPercent?: number | null;
  missingRetailPriceSkuCount?: number;
  missingCostPriceSkuCount?: number;
  valuationState?: 'empty' | 'partial' | 'complete';
}
export interface ReadModelData extends ReadModelCore {
  availableScopes: ScopeReadModel[];
  coverageByLocation: LocationCoverageReadModel[];
  archiveSnapshot?: RoundArchiveSnapshot;
  events?: RoundArchiveEvents;
  reviewEvents?: RoundArchiveEvent[];
  operationEvents?: RoundArchiveEvent[];
  locationTransferEvents?: RoundArchiveEvent[];
  inventoryBalanceEvents?: RoundArchiveEvent[];
  noteEvents?: RoundArchiveEvent[];
  frozenRows?: Array<Record<string, unknown> & { productId: EntityId }>;
  availableArchives?: Array<{ roundId: EntityId; name: string; frozenRevision: Revision; frozenAt: string; summary: Record<string, unknown> }>;
  permission?: { unlocked: boolean; hasPassword: boolean };
  movements?: Array<Record<string, unknown>>;
  inventoryBatches?: Array<{ roundId: EntityId; name: string; frozenRevision: Revision; frozenAt: string; finishedAt?: string | null; summary?: Record<string, unknown> }>;
  [key: string]: unknown;
}

export interface LedgerPreviewRequest { fileName: string; fileData: ArrayBuffer | Uint8Array; mapping?: Record<string, string>; }
export interface LedgerPreview {
  previewToken: EntityId;
  sourceName: string;
  exportedAt: string | null;
  totalRows: number;
  acceptedRows: number;
  pendingRows: number;
  duplicateRows: number;
  invalidRows: number;
  unknownProducts: number;
  rowIssues: Array<{ rowNumber: number; code: string; message: string }>;
}
export interface CommitLedgerRequest extends MutationRequest { previewToken: EntityId; roundName?: string; }
export interface PauseRoundRequest extends MutationRequest { roundId: EntityId; }
export interface ResumeRoundRequest extends MutationRequest { roundId: EntityId; }
export interface VoidRoundRequest extends MutationRequest { roundId: EntityId; reason: string; }

export interface ScanRequest extends MutationRequest {
  roundId: EntityId;
  scopeId: ScopeId;
  locationId: LocationId | null;
  barcodeRaw: string;
  occurredAt?: string;
}
export interface AdjustCountRequest extends MutationRequest {
  roundId: EntityId;
  scopeId: ScopeId;
  locationId: LocationId | null;
  productId: EntityId;
  action: 'append' | 'set-total' | 'confirm-zero' | 'reverse';
  quantity?: PhysicalQtyUnits;
  originalEventId?: EntityId;
  reason?: string;
}
export interface TransferLocationRequest extends MutationRequest {
  productId: EntityId;
  fromLocationId: LocationId | null;
  toLocationId: LocationId | null;
  physicalQtyUnits: PhysicalQtyUnits;
  roundId?: EntityId;
  scopeId?: ScopeId;
}
export type MovementKind = 'sale' | 'return' | 'receipt' | 'transfer-in' | 'transfer-out' | 'internal-transfer' | 'loss' | 'other' | 'reverse';
export interface RecordMovementRequest extends MutationRequest {
  roundId: EntityId;
  scopeId: ScopeId | null;
  locationId: LocationId | null;
  sourceLocationId: LocationId | null;
  targetLocationId: LocationId | null;
  productId?: EntityId;
  barcodeRaw?: string;
  movementType: MovementKind;
  quantity: PhysicalQtyUnits;
  originalEventId?: EntityId;
  physicalAt?: string;
  ledgerAt?: string;
  sourceDocumentKey?: string;
  isInCountProjection?: boolean;
  evidenceNote?: string;
}

export interface UpdateProductRequest extends MutationRequest {
  productId: EntityId;
  patch: Partial<{
    productName: string; skuCode: string | null; brand: string | null; modelCode: string | null;
    color: string | null; size: string | null; specification: string | null; categoryId: EntityId | null;
    productKind: ProductKind; retailPriceCents: MoneyCents | null; costPriceCents: MoneyCents | null;
    currencyCode: string | null;
  }>;
}
export interface UpdateCategoryRequest extends MutationRequest {
  categoryId: EntityId;
  patch: Partial<{ name: string; parentId: EntityId | null; sortOrder: number; isActive: boolean }>;
}
export interface UpdateNoteRequest extends MutationRequest {
  scopeType: 'product' | 'round' | 'business-event' | 'coverage' | 'category';
  scopeId: EntityId;
  noteText: string;
  supersedesNoteId?: EntityId;
}
export interface RecordServiceCountRequest extends MutationRequest {
  roundId: EntityId; productId?: EntityId; barcodeRaw: string; quantity: PhysicalQtyUnits; note?: string;
}
export interface CreateHoldRequest extends MutationRequest {
  roundId: EntityId; scopeId: ScopeId; productId: EntityId; quantity: PhysicalQtyUnits;
  note?: string; locationId?: LocationId | null;
}
/** For confirm-sale, the caller must create saleEventId once and reuse it unchanged on retries. */
export type ResolveHoldRequest = MutationRequest & {
  holdEventId: EntityId;
  sourceDocumentKey?: string; physicalAt?: string; note?: string;
} & (
  { resolution: 'confirm-sale'; saleEventId: EntityId; countedInRound?: boolean } |
  { resolution: 'cancel'; saleEventId?: EntityId }
);
export interface ReviewItemRequest extends MutationRequest {
  roundId: EntityId; productId?: EntityId; eventId?: EntityId;
  status: 'approved' | 'rejected' | 'pending'; reviewFingerprint: string;
  mark?: string | null; tags?: string[]; reason?: string;
}
export interface ResolveUnmatchedRequest extends MutationRequest {
  eventId: EntityId;
  productId?: EntityId;
  newProduct?: {
    productName: string;
    productKind: 'physical' | 'service';
    skuCode?: string | null;
    categoryId?: EntityId | null;
  };
}
export interface FinishRoundRequest extends MutationRequest {
  roundId: EntityId;
  confirmedScopeIds: ScopeId[];
  confirmed: true;
}
export interface FinishRoundResult {
  roundId: EntityId;
  state: 'completed';
  syncedProductIds: EntityId[];
  preservedPendingProductIds: EntityId[];
  excludedServiceProductIds: EntityId[];
  finishedAt: string;
  archiveSnapshot: RoundArchiveSnapshot;
}
export interface DeleteArchiveRequest extends MutationRequest { archiveId: EntityId; confirmed: true; }
export interface DeleteArchiveResult { archiveId: EntityId; removedFromHistory: true; }
export interface ReopenRoundRequest extends MutationRequest { roundId: EntityId; }
export interface ReopenRoundResult { roundId: EntityId; reopenedFromRoundId: EntityId; roundName: string; state: 'open'; version: number; }
export interface ResetOperationalDataRequest extends MutationRequest { confirmed: true; }
export interface ResetOperationalDataResult {
  reset: true;
  removedCounts: Record<string, number>;
  preserved: {
    inventoryBalances: number;
    ledgerSnapshots: number;
    products: number;
    locations: number;
    sceneReferences: number;
  };
}
export interface AdjustInventoryBalanceRequest extends MutationRequest {
  productId: EntityId;
  locationId?: LocationId | null;
  deltaUnits: number;
  reason: string;
}

export interface ExportReportRequest extends MutationRequest {
  kind: 'round-summary' | 'round-workbook' | 'stock' | 'ledger';
  roundId?: EntityId;
  locationId?: LocationId | null;
  scope?: Record<string, unknown>;
  filters?: Record<string, unknown>;
  confirmed: true;
}
export interface ExportReportResult { fileName: string; filePath: string; sourceRevision: Revision; sha256: string; }
export interface CreateBackupRequest extends MutationRequest { confirmed: true; }
export interface RestoreBackupRequest extends MutationRequest {
  fileName: string;
  fileData: ArrayBuffer | Uint8Array;
  confirmed: true;
}

export interface DataChanged {
  revision: Revision;
  views: ViewKey[];
  roundIds: EntityId[];
  productIds: EntityId[];
  reasonCode: string;
}
export interface ShishuApi {
  readModel(request: ReadModelRequest): Promise<CommandResult<ReadModelData>>;
  readRound(request: ReadRoundRequest): Promise<CommandResult<ReadRoundData>>;
  previewLedger(request: LedgerPreviewRequest): Promise<CommandResult<LedgerPreview>>;
  commitLedger(request: CommitLedgerRequest): Promise<CommandResult<unknown>>;
  pauseRound(request: PauseRoundRequest): Promise<CommandResult<unknown>>;
  resumeRound(request: ResumeRoundRequest): Promise<CommandResult<unknown>>;
  voidRound(request: VoidRoundRequest): Promise<CommandResult<unknown>>;
  scan(request: ScanRequest): Promise<CommandResult<unknown>>;
  adjustCount(request: AdjustCountRequest): Promise<CommandResult<unknown>>;
  transferLocation(request: TransferLocationRequest): Promise<CommandResult<unknown>>;
  recordMovement(request: RecordMovementRequest): Promise<CommandResult<unknown>>;
  updateProduct(request: UpdateProductRequest): Promise<CommandResult<unknown>>;
  updateCategory(request: UpdateCategoryRequest): Promise<CommandResult<unknown>>;
  updateNote(request: UpdateNoteRequest): Promise<CommandResult<unknown>>;
  recordServiceCount(request: RecordServiceCountRequest): Promise<CommandResult<unknown>>;
  createHold(request: CreateHoldRequest): Promise<CommandResult<unknown>>;
  resolveHold(request: ResolveHoldRequest): Promise<CommandResult<unknown>>;
  reviewItem(request: ReviewItemRequest): Promise<CommandResult<unknown>>;
  resolveUnmatched(request: ResolveUnmatchedRequest): Promise<CommandResult<unknown>>;
  finishRound(request: FinishRoundRequest): Promise<CommandResult<FinishRoundResult>>;
  adjustInventoryBalance(request: AdjustInventoryBalanceRequest): Promise<CommandResult<unknown>>;
  exportReport(request: ExportReportRequest): Promise<CommandResult<ExportReportResult>>;
  deleteArchive(request: DeleteArchiveRequest): Promise<CommandResult<DeleteArchiveResult>>;
  reopenRound(request: ReopenRoundRequest): Promise<CommandResult<ReopenRoundResult>>;
  resetOperationalData(request: ResetOperationalDataRequest): Promise<CommandResult<ResetOperationalDataResult>>;
  createBackup(request: CreateBackupRequest): Promise<CommandResult<ExportReportResult>>;
  restoreBackup(request: RestoreBackupRequest): Promise<CommandResult<unknown>>;
  onDataChanged(listener: (event: DataChanged) => void): () => void;
}

module.exports = {
  MAX_BACKUP_BYTES,
  VIEW_KEYS: runtime_VIEW_KEYS,
  ROUND_STATES: runtime_ROUND_STATES,
  COVERAGE_STATES: runtime_COVERAGE_STATES,
  PRODUCT_KINDS: runtime_PRODUCT_KINDS,
  ERROR_CODES: runtime_ERROR_CODES,
  COMMAND_NAMES: runtime_COMMAND_NAMES,
  COMMAND_MODES: runtime_COMMAND_MODES,
  IPC_CHANNELS: runtime_IPC_CHANNELS,
  AFFECTED_VIEWS_BY_COMMAND: runtime_AFFECTED_VIEWS_BY_COMMAND,
  REASON_CODE_BY_COMMAND: runtime_REASON_CODE_BY_COMMAND,
  DATA_CHANGED_CHANNEL: runtime_DATA_CHANGED_CHANNEL
};
