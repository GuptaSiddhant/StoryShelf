/**
 * Reusable server-rendered UI primitives (hono/jsx, no client framework).
 *
 * Facade over the widget-family modules: `buttons.tsx` (Button, Tabs),
 * `feedback.tsx` (Badge, statusTone, Alert, EmptyState, Stat), `forms.tsx`
 * (Field, TextareaField, SelectField), `layout.tsx` (Card, PageHeader),
 * `stacks.tsx` (HStack, VStack), plus `icons/icon.tsx` (Icon), `avatar.tsx`,
 * `compare-stage.tsx`, `progress.tsx`, `code-block.tsx`, `subnav.tsx`, `filter-input.tsx`, `preview-embed.tsx`, `time.tsx`, `kbd.tsx`, `segmented.tsx`, `table.tsx`, `thumbnail.tsx`, `dropdown.tsx`.
 * Import from here; the family modules are
 * an organizational detail.
 */
export { Button, Tabs } from "./buttons.tsx";
export {
  Absent,
  Alert,
  Badge,
  EmptyState,
  LiveStatus,
  Meta,
  Stat,
  StatGroup,
  statusLabel,
  statusTone,
  valueWithUnit,
} from "./feedback.tsx";
export { CheckField, Field, Form, FormActions, SelectField, TextareaField } from "./forms.tsx";
export { Card, CardSection, PageHeader, SectionTitle } from "./layout.tsx";
export { HStack, VStack } from "./stacks.tsx";
export { StatTile } from "./stat-tile.tsx";
export { Avatar, AvatarGroup } from "./avatar.tsx";
export { DefinitionList, Disclosure } from "./disclosure.tsx";
export { Dialog, DialogLink } from "./dialog.tsx";
export { Dropdown, DropdownDivider, DropdownItem } from "./dropdown.tsx";
export { Icon } from "./icons/icon.tsx";
export type { IconName } from "./icons/paths.ts";
export { Kbd } from "./kbd.tsx";
export { OptionFields, parseOptionFields, type OptionFieldsItem } from "./option-fields.tsx";
export { Option, OptionList } from "./option-list.tsx";
export { Segmented, type SegmentedItem } from "./segmented.tsx";
export { SummaryList, type SummaryItem } from "./summary-list.tsx";
export { Table } from "./table.tsx";
export { Thumbnail } from "./thumbnail.tsx";
export {
  CompareStage,
  formatSize,
  sizesDiffer,
  type CompareStageProps,
  type ImageSize,
} from "./compare-stage.tsx";
export { Progress } from "./progress.tsx";
export { PreviewEmbed, PREVIEW_SANDBOX } from "./preview-embed.tsx";
export { DesignPreview, DesignReference } from "./design-reference.tsx";
export { CodeBlock, Command } from "./code-block.tsx";
export { LogView, type LogViewRow } from "./log-view.tsx";
export { FilterInput } from "./filter-input.tsx";
export { RelativeTime, Time, formatAbsolute, formatRelative } from "./time.tsx";
export { SidebarLayout, SubNavLayout, type SubNavItem } from "./subnav.tsx";
