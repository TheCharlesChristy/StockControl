/** Unset and set-to-blank mean the same thing: nobody has said. */
const configured = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();

  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
};

/**
 * Who runs this copy of StockControl, as the business itself has stated it.
 *
 * Every field is read at build time and none has a default. A legal page that
 * invents a company name, or a registration number that merely looks right, is
 * worse than one that says nobody has filled it in — so each field is either
 * what the business supplied or `undefined`, and the pages say which.
 */
export interface Installation {
  readonly controller: string | undefined;
  readonly contact: string | undefined;
  readonly companyNumber: string | undefined;
  readonly registeredOffice: string | undefined;
  readonly icoRegistrationNumber: string | undefined;
  /**
   * Set when the business has decided it is exempt from the data protection
   * fee, so there is no number to show. Not inferred from a blank number: blank
   * means nobody has said, and an exemption is a decision somebody took.
   */
  readonly icoFeeExempt: boolean;
  readonly hostingRegion: string | undefined;
}

/*
 * Read on each call rather than once at import, so a test can set the
 * environment it is about without re-importing every page.
 */
export const readInstallation = (): Installation => ({
  controller: configured(import.meta.env.VITE_DATA_CONTROLLER_NAME),
  contact: configured(import.meta.env.VITE_PRIVACY_CONTACT),
  companyNumber: configured(import.meta.env.VITE_COMPANY_NUMBER),
  registeredOffice: configured(import.meta.env.VITE_REGISTERED_OFFICE),
  icoRegistrationNumber: configured(import.meta.env.VITE_ICO_REGISTRATION_NUMBER),
  hostingRegion: configured(import.meta.env.VITE_HOSTING_REGION),
  icoFeeExempt: configured(import.meta.env.VITE_ICO_FEE_EXEMPT)?.toLowerCase() === "true",
});

/** True once the two details every notice depends on have been supplied. */
export const isControllerNamed = (installation: Installation): boolean =>
  installation.controller !== undefined && installation.contact !== undefined;

export const controllerOrFallback = (installation: Installation): string =>
  installation.controller ?? "the business you work for, which runs this copy of StockControl";

export const contactOrFallback = (installation: Installation): string =>
  installation.contact ?? "Ask your manager, or whoever set up your StockControl account.";

/** A contact that is an email address can be made a mail link; anything else cannot. */
export const emailAddressOf = (contact: string | undefined): string | undefined =>
  contact !== undefined && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(contact) ? contact : undefined;
