import { Brand } from './pokemon';

export type ListLabel = Brand<string, 'ListLabel'>;
export type ListSlug = Brand<string, 'ListSlug'>;

export type ShownForms = { alternative: boolean; costume: boolean; visual: boolean };
export const DEFAULT_SHOWN_FORMS: ShownForms = { alternative: false, costume: false, visual: false };

export interface LabelEntry {
    label: ListLabel;
    slug: ListSlug;
    isLocked?: boolean;
    shownForms?: Partial<ShownForms>;
}
