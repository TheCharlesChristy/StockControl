/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Who is answerable for the personal data this installation holds — the
   * business running it, not the software. A privacy notice that names nobody
   * tells a person nothing about who to ask, so this is set per installation
   * at build time and the notice says plainly when it has not been.
   */
  readonly VITE_DATA_CONTROLLER_NAME?: string;
  /** Where a person sends a question or a request about their information. */
  readonly VITE_PRIVACY_CONTACT?: string;
  /** Companies House number of the controller, if it is a company. A sole trader leaves it blank. */
  readonly VITE_COMPANY_NUMBER?: string;
  /** Registered office of the controller if a company, otherwise its business address. */
  readonly VITE_REGISTERED_OFFICE?: string;
  /** "true" when the controller has decided it is exempt from the ICO data protection fee. */
  readonly VITE_ICO_FEE_EXEMPT?: string;
  /** Where the database and uploaded photographs are hosted, e.g. "Netherlands (europe-west4)". */
  readonly VITE_HOSTING_REGION?: string;
  /** The controller's data protection fee registration number with the ICO. */
  readonly VITE_ICO_REGISTRATION_NUMBER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
