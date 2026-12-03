/**
 * Composiciones custom sobre primitivas shadcn/Base UI de @odentia/ui.
 * Consumen tokens del theme de @odentia/ui (src/styles/globals.css),
 * nunca hex hardcodeado. Primitivas vienen del registry shadcn (Button, Card,
 * Input, Label, Field, Skeleton, Spinner, Empty, Sheet/Drawer); aquí viven
 * solo las composiciones que no existen en el registry (PageShell, AppShell,
 * SectionNav, FormDrawer, estados, filtros, DataTable) y el catálogo de
 * copy compartido `common`.
 */

export type {
  AppShellNavEntry,
  AppShellNavGroup,
  AppShellNavItem,
  AppShellProps,
  AppShellUser,
  AppShellUserMenuItem,
  NavIcon,
  ShellLinkComponent,
} from "./app-shell.js"
export {
  AgentMark,
  type AgentMarkProps,
  AgentSurface,
  type AgentSurfaceProps,
} from "./agent-mark.js"
export {
  AiQuestion,
  type AiQuestionProps,
  AiSuggestion,
  AiSuggestionBar,
  type AiSuggestionBarProps,
  AiSuggestionChips,
  type AiSuggestionChipsProps,
  AiSuggestionMark,
  type AiSuggestionMarkProps,
  type AiSuggestionProps,
  aiSuggestedClass,
} from "./ai-suggestion.js"
export { AppShell, isNavItemActive, useIconSidebarWhileMounted } from "./app-shell.js"
export {
  FlowDiagram,
  type FlowDiagramActor,
  type FlowDiagramProps,
  type FlowDiagramStep,
} from "./flow-diagram.js"
export { AuthCard } from "./auth-card.js"
export { AuthAside, AuthSplit } from "./auth-split.js"
export { AccessLinkPasswordGate, type AuthFetch } from "./access-link-gate.js"
export { type ClinicAgreementStatus, LegalGate, type LegalLinks } from "./legal-gate.js"
export { NewPasswordDialog } from "./new-password-dialog.js"
export { PasswordInput, type PasswordRequirement } from "./password-input.js"
export { isPasswordBreachedOnline, PASSWORD_MIN_LENGTH, usePasswordRequirements } from "./password-requirements.js"
export { Brand } from "./brand.js"
export {
  BarChart,
  BarList,
  type BarListProps,
  type BarListRow,
  type ChartCategory,
  type ChartPoint,
  ColumnChart,
  type ColumnChartProps,
  type ColumnSeries,
  DonutChart,
  FunnelChart,
  type HeatmapAxis,
  HeatmapGrid,
  type HeatmapGridProps,
  LineChart,
  type LineChartProps,
  type LineSeries,
  niceTicks,
  rangeTicks,
  scaleLevel,
  type SeriesTone,
  ShareBar,
  type SharePart,
  Sparkline,
  TrendChart,
  WaterfallChart,
  type WaterfallChartProps,
  type WaterfallStep,
} from "./charts/index.js"
export { common } from "./common.js"
export {
  ConfirmDialog,
  type ConfirmDialogProps,
  type ConfirmVariant,
  UnsavedDialog,
  type UnsavedDialogProps,
} from "./confirm-dialog.js"
export {
  DataTable,
  type DataTableProps,
  DataTableSkeleton,
  type DataTableSkeletonProps,
} from "./data-table.js"
export type { ColumnViewMeta, DataTableView } from "./data-table-view.js"
export * from "./detail/index.js"
export {
  applicationServerKey,
  canOfferInstall,
  createDevicePush,
  type DevicePush,
  type DevicePushOptions,
  type DevicePushPaths,
  type DevicePushRequest,
  isAppleMobile,
  isInstalled,
  isInternalPath,
  listenForInstall,
  notificationPermission,
  offerInstall,
  PushBlockedError,
  type PushSupport,
  pushSupport,
  registerAppWorker,
  subscribeInstall,
  subscribePermission,
} from "./device-push.js"
export { EmptyState, type EmptyStateProps } from "./empty-state.js"
export { ExpandableText, type ExpandableTextProps } from "./expandable-text.js"
export { ListeningIndicator, type ListeningIndicatorProps, type ListeningState } from "./listening-indicator.js"
export { useMicLevel, type MicLevel, type MicStreamState } from "./use-mic-level.js"
export { listeningClock, type ListeningStatus, useListeningStatus } from "./use-listening-status.js"
export { SpeechInput, type SpeechInputProps } from "./speech-input.js"
export { type ApiErrorShape, ErrorState, type ErrorStateProps } from "./error-state.js"
export { RouteErrorScreen } from "./route-error-screen.js"
export * from "./form/index.js"
export {
  HeaderCompactProvider,
  HeaderUtilitiesProvider,
  useHeaderCompact,
  useHeaderFit,
  useHeaderUtilities,
} from "./header-utilities.js"
export { KpiCard, type KpiCardProps } from "./kpi-card.js"
export { UsageMeter, type UsageMeterProps, usageMeterLevel } from "./usage-meter.js"
export { PageNotice, type PageNoticeProps } from "./page-notice.js"
export { NoticeStrip, type NoticeStripProps, type NoticeTone, type StripNotice, sortNotices } from "./notice-strip.js"
export * from "./list-filtering/index.js"
export {
  DataRefreshMarker,
  type DataRefreshMarkerProps,
  LoadingState,
  type LoadingStateProps,
  PagePending,
  SkeletonRegion,
} from "./loading-state.js"
export { type KeptInPage, useDraftBlocker } from "./draft-blocker.js"
export {
  type DetailDrawerSize,
  type DetailMode,
  type DetailPanelSize,
  MasterDetail,
  type MasterDetailProps,
  useDetailMode,
} from "./master-detail.js"
export { DockedSurface, type DockedSurfaceProps, useDockDecision, useDraftSaved } from "./docked-surface.js"
export {
  MobileNavTrigger,
  PageHeader,
  PageHeaderMenu,
  type PageHeaderMenuItem,
  type PageHeaderPrimary,
  type PageHeaderProps,
} from "./page-header.js"
export { ALSO_HAVE_LIMIT, AlsoHave, type AlsoHaveGroup, AppMark, placesCount } from "./also-have.js"
export {
  groupPlaces,
  type Place,
  type PlaceAction,
  type PlaceAlert,
  PlaceSwitcher,
  type PlaceSwitcherProps,
  placeLine,
} from "./place-switcher.js"
export { ScrollingTabsList } from "./scrolling-tabs-list.js"
export { type ViewTabOption, type ViewTabsProps, ViewTabs } from "./view-tabs.js"
export { PersonAvatar, type PersonAvatarProps, personFirstName, personInitials } from "./person-avatar.js"
export {
  ADJUSTED_IMAGE_SIZE,
  ImageAdjust,
  type ImageAdjustProps,
  type ImageAdjustShape,
  type ImageAdjustValue,
  renderAdjustedImage,
} from "./image-adjust.js"
export {
  type DraftGuardComponent,
  DraftKeptInPage,
  SideColumn,
  type SideColumnProps,
  type SideColumnWidth,
  SideDockPortal,
  SideDockProvider,
  type SideDockScope,
  SideDockScopeProvider,
  SideDockSlot,
  type StaysBesideOptions,
  useSideColumnWidth,
  useDraftKeptInPage,
  useSideDock,
  useSideDockScope,
  useSidebarWidth,
  useStaysBeside,
} from "./side-dock.js"
export { PageShell, type PageShellProps, useInsidePageShell } from "./page-shell.js"
export * from "./phone/index.js"
export { RadioChips, type RadioChipsProps } from "./radio-chips.js"
export { TaskCard, type TaskCardOwner, type TaskCardProps } from "./task-card.js"
export {
  type RowActionItem,
  RowActions,
  type RowActionsProps,
  type RowActionTone,
} from "./row-actions.js"
export { DatePickerButton, type DatePickerButtonProps } from "./date-picker-button.js"
export * from "./dates/index.js"
export * from "./schedule/index.js"
export {
  SectionNav,
  type SectionNavGroup,
  type SectionNavItem,
  type SectionNavMobilePosition,
  type SectionNavProps,
  type SectionNavSide,
} from "./section-nav/index.js"
export {
  type FormatRegion,
  formatCountry,
  formatLocale,
  formatTimeZone,
  setFormatRegion,
} from "./locale.js"
export { normalizeSearchText } from "./text.js"
export {
  AUTHENTICATOR_STORES,
  groupedSecret,
  RECOMMENDED_AUTHENTICATORS,
  totpDigits,
  totpSecret,
} from "./totp.js"
export {
  applyTheme,
  readStoredTheme,
  resolveTheme,
  THEME_STORAGE_KEY,
  type ThemeMode,
  ThemeTabs,
  useTheme,
} from "./theme.js"
export * from "./time-zone/index.js"
export * from "./account/index.js"
export {
  ASK_HELP_EVENT,
  FOLLOW_UP_MS,
  HELP_NAME,
  type HelpReply,
  helpReply,
  OPEN_HELP_EVENT,
  openSupportRequest,
  previousOf,
} from "./help/help-reply.js"
