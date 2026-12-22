import { isAdminRole, type UserRole } from "@stockcontrol/contracts";

const isAdmin = (role: UserRole | undefined): boolean => role !== undefined && isAdminRole(role);

export interface PageHelpStep {
  readonly title: string;
  readonly body: string;
  /** A CSS selector for the live control or region this step demonstrates. */
  readonly target?: string;
  readonly targetLabel?: string;
}

export interface PageHelpContent {
  readonly title: string;
  readonly intro: string;
  readonly steps: readonly PageHelpStep[];
}

const content = (
  title: string,
  intro: string,
  steps: readonly PageHelpStep[],
): PageHelpContent => ({ title, intro, steps });

const guidedStep = (
  title: string,
  body: string,
  target?: string,
  targetLabel?: string,
): PageHelpStep => {
  return {
    title,
    body,
    ...(target === undefined ? {} : { target }),
    ...(targetLabel === undefined ? {} : { targetLabel }),
  };
};

const genericContent = content(
  "Using this page",
  "Use the highlighted part of the page as your starting point.",
  [
    guidedStep(
      "Start with the control highlighted above",
      "Use the search, filter, link, or button highlighted on the page. The control stays available while this guide is open, so you can try it before moving on.",
    ),
    guidedStep(
      "Use links to move through a workflow",
      "Item references, job numbers, and people’s names open their detail pages. Follow the link when you need to inspect a record or complete its next action.",
    ),
    guidedStep(
      "Report a problem from the page",
      "If a control is missing or an action fails, close this guide and choose Report an issue in the top bar. Include what you expected and what happened.",
    ),
  ],
);

export function pageHelpFor(path: string, role?: UserRole): PageHelpContent {
  if (path === "/sign-in") {
    return content(
      "Sign in",
      "Enter the credentials supplied by your StockControl administrator.",
      [
        guidedStep(
          "Type your username",
          "Select the Username field and enter the name supplied by your Admin. StockControl checks the format before it sends the sign-in request.",
          "#username",
          "Username field",
        ),
        guidedStep(
          "Type your password",
          "Select Password and enter your password. Use the eye button inside the field if you need to check the text before submitting.",
          "#password",
          "Password field",
        ),
        guidedStep(
          "Submit the form",
          "Select Sign in once both fields are complete. A successful sign-in opens Home, or returns you to the item or job link you were trying to open.",
          "button[type=submit]",
          "Sign in button",
        ),
      ],
    );
  }

  if (path === "/dashboard") {
    if (role === "Engineer") {
      return content(
        "Your Home",
        "Look a part up, or pick up one of your jobs. The stock set aside for you is listed on the job it belongs to.",
        [
          guidedStep(
            "Find a part",
            "Press Find a part, job or place and type a name, code or barcode. Results appear as you type.",
            '[data-help-target="dashboard-find"]',
            "Find a part",
          ),
          guidedStep(
            "Open one of your jobs",
            "Select a job under Your jobs. The two numbers beside it are what is still to take and what is already on site. Its detail page lets you take the stock set aside for you to the job site and bring back what you did not use.",
            '[data-help-target="dashboard-engineer-jobs"]',
            "Your jobs",
          ),
          guidedStep(
            "Check your requests",
            "You asked for lists what you have requested and whether it is waiting, approved or turned down.",
            '[data-help-target="dashboard-engineer-requests"]',
            "You asked for",
          ),
        ],
      );
    }

    return content(
      "Home",
      "Home shows what is waiting on you. A line only appears when there is something to do.",
      [
        guidedStep(
          "Start at the top",
          "Each line under Also needs you is one thing waiting on you with one button that deals with it: check a finished job, order parts running low, return stock left on a closed job, or confirm a delivery.",
          '[data-help-target="dashboard-stats"]',
          "What is waiting on you",
        ),
        guidedStep(
          "Review a request",
          "Approve the quantity you can provide, or reject with a reason. The Stock requests tab under Jobs has the full list.",
          '[data-help-target="dashboard-requests"]',
          "Requests to approve",
        ),
        guidedStep(
          "Open the work record",
          "Select a job under Open jobs to set stock aside, assign people, or check what has already reached the site.",
          '[data-help-target="dashboard-jobs"]',
          "Open jobs",
        ),
        guidedStep(
          "Look back when you need to",
          "Stock waiting to be taken to site and Recent activity are closed until you select them.",
          '[data-help-target="dashboard-more"]',
          "Stock waiting and recent activity",
        ),
      ],
    );
  }

  if (path === "/inventory") {
    return content("Parts", "Find a part, see where it is and how much is free to take.", [
      guidedStep(
        "Search the catalogue",
        "Type a name, code, barcode, or part number in the search box at the top. The list changes as you type. Running low shows only the parts below their minimum.",
        '[data-help-target="inventory-search"]',
        "Search and Running low",
      ),
      guidedStep(
        "See where a part is",
        "The outlined label on each row is the store it is in. On a computer, select a row to see every place that holds it. Free to take means store stock minus what is set aside for jobs.",
        '[data-help-target="inventory-results"]',
        "Parts list",
      ),
      guidedStep(
        "Open, create, or export",
        "Select a part to open it. Office and Admin users can use New part to add one, or More to download the current search or import from a spreadsheet.",
        '[data-help-target="inventory-actions"]',
        "New part and More",
      ),
    ]);
  }

  if (path === "/stock") {
    return content("Find stock", "Look up a part and see how much is free to take.", [
      guidedStep(
        "Search for a part",
        "Type a name, code, barcode or part number. The outlined label on each row is the store it is in. Free to take is what is in stores and not already set aside for a job.",
        '[data-help-target="find-stock-table"]',
        "Stock search",
      ),
      guidedStep(
        "Open it to take or request",
        "Select a part to open it. From there you can take it from a store, or ask the Office for more.",
      ),
    ]);
  }

  if (path === "/stock-capture") {
    return content("Goods in", "Photograph or scan what has arrived, then add it all in one go.", [
      guidedStep(
        "Choose the store",
        "Pick where this delivery is going once. It is remembered for next time.",
      ),
      guidedStep(
        "Scan or photograph each item",
        "Every item becomes a line. A barcode StockControl already knows is filled in at once. Anything else waits on your device until you press Identify, which reads all the waiting photos together and says where they go and that it uses AI credit.",
      ),
      guidedStep(
        "Check only what it was unsure about",
        "Tap Yes, that's it or pick another match. Change the quantity if it is not one. Then press Add to put every ready line into stock.",
      ),
    ]);
  }

  if (path.startsWith("/inventory/")) {
    return content(
      "Item details",
      "Use this record to check stock, perform an allowed movement, and trace the result.",
      [
        guidedStep(
          "Read before moving stock",
          "Free to take is the number at the top, with what is set aside for jobs and out on job sites in a line beneath it. Check it and Where it is before choosing an operation.",
          '[data-help-target="item-stock-balances"]',
          "Stock summary and locations",
        ),
        guidedStep(
          "Choose the operation that matches the movement",
          role === "Engineer"
            ? "Use Take from store when you are taking stock for your work, or Request stock when you need the Office team to provide more. Setting stock aside and taking it to site belong on a job page."
            : "Use Add stock for incoming stock, Take from store when stock leaves, and More for setting it aside for a job, moving it to another store, fixing the count, editing, or archiving.",
          role === "Engineer"
            ? '[data-help-target="item-take"]'
            : '[data-help-target="item-receive"]',
          role === "Engineer" ? "Take from store / Request stock" : "Add stock",
        ),
        guidedStep(
          "Trace and identify the item",
          "Under Where it is, the plan shows the shelf in blue; press it for the whole map. Open Label, QR code and barcode to see the code for this item and print its label. See the full log opens the transaction history.",
          '[data-help-target="item-scan"]',
          "Scan and print label panel",
        ),
      ],
    );
  }

  if (path === "/jobs") {
    return content("Jobs", "Filter the work list, then open a job to handle its stock.", [
      guidedStep(
        "Search and filter the list",
        "Search by job number, name, or customer. Use the buttons beside it to show open, closed or all jobs, or only the ones assigned to you.",
        '[data-help-target="jobs-filters"]',
        "Job search and filters",
      ),
      guidedStep(
        "Open the job record",
        "Select a job to open it. The detail page shows assignees, stock set aside, stock at site, and activity.",
        '[data-help-target="jobs-results"]',
        "Jobs list",
      ),
      guidedStep(
        role === "Engineer" ? "Ask for missing work" : "Create a job when work is confirmed",
        role === "Engineer"
          ? "Engineers can view and work on jobs but cannot create them. Ask an Office or Admin user to create the job and assign you."
          : "Select New job, enter Job name and Customer, then select Create job. StockControl creates the job number and job-site location automatically.",
        role === "Engineer" ? undefined : '[data-help-target="jobs-new"]',
        role === "Engineer" ? undefined : "New job",
      ),
    ]);
  }

  if (path.startsWith("/jobs/")) {
    return content(
      "Job details",
      "Follow the job from assignment to setting stock aside, taking it to site, and close.",
      [
        guidedStep(
          "Check status and assignees",
          role === "Engineer"
            ? "Read the status line, then check on the People tab that you are assigned to the job. Ask Office or Admin users to change assignments."
            : "Open the People tab to add or remove active team members. Assigned people see the job on their Home.",
          '[data-help-target="job-summary"]',
          "Job status and summary",
        ),
        guidedStep(
          "Set stock aside for the job",
          "Select Set aside stock, choose an item, enter the quantity, and submit. This holds free stock for the job but does not move it yet.",
          '[data-help-target="job-reserve"]',
          "Set aside stock",
        ),
        guidedStep(
          "Take stock to site, or free it up",
          "Tick each part as you pick it up; the outlined label says which shelf it is on. Change the number if you are taking fewer, then press Take parts to site once for all of them. What is already there is under On site, where Bring back returns what you did not use. Under the three dots, Take from another store is for a part held in more than one place" +
            (role === "Engineer"
              ? "."
              : ", and Don't need the rest frees the stock that was set aside."),
          '[data-help-target="job-reservations"]',
          "Stock list",
        ),
        ...(role === "Engineer"
          ? []
          : [
              guidedStep(
                "Close the job when work is complete",
                "Select Close job (or Check and close once an engineer has finished it) and confirm. Anything still set aside is freed up; stock already at the job site stays there and remains visible in the job record.",
                '[data-help-target="job-close"]',
                "Close job",
              ),
            ]),
      ],
    );
  }

  if (path === "/requests") {
    if (role === "Engineer") {
      return content(
        "Stock requests",
        "Engineers raise requests from an item page; Office and Admin users make the decision here.",
        [
          guidedStep(
            "Raise a request from an item",
            "Open an item detail page and select Request stock. Enter the quantity and, if relevant, the job it is for. Your request appears under You asked for on Home.",
          ),
          guidedStep(
            "Ask an authorised user to review it",
            "Office and Admin users can approve an amount, set it aside for a named job, or reject it with a reason. Contact them if the request is still waiting.",
          ),
        ],
      );
    }

    return content(
      "Stock requests",
      "Review waiting requests and record the decision that matches the stock you can provide.",
      [
        guidedStep(
          "Choose the queue to review",
          "Status starts at Waiting. Choose Approved, Rejected, Withdrawn, or All requests when you need to inspect previous decisions.",
          '[data-help-target="requests-status"]',
          "Status filter",
        ),
        guidedStep(
          "Approve only what you can provide",
          "On a waiting request, select Approve, check or amend Quantity to approve, add an optional note, and confirm. A named job has the stock set aside for it.",
          '[data-help-target="requests-list"]',
          "Request list and decisions",
        ),
        guidedStep(
          "Reject with a reason when needed",
          "Select Reject when the request cannot be fulfilled. Enter a reason so the requester knows what decision was made and why.",
          '[data-help-target="requests-list"]',
          "Request list and decisions",
        ),
      ],
    );
  }

  if (path === "/activity/usage-statistics") {
    return content(
      "Usage statistics",
      "See where the app is hard to use, from anonymous counts of screens, buttons and task times.",
      [
        guidedStep(
          "Start with Fix these first",
          "Each line says what was seen and what to change. Copy as a brief gives you the same words to paste to whoever builds the change.",
        ),
        guidedStep(
          "Check the tasks table",
          "It shows how often an everyday job is started, finished and left, and how long it takes on a phone and on a computer. Figures built on fewer than ten events are hidden.",
        ),
      ],
    );
  }

  if (path === "/activity/chatgpt") {
    return content(
      "ChatGPT activity",
      "See what has been done in StockControl through ChatGPT, and who connected it.",
      [
        guidedStep(
          "Narrow the calls",
          "Filter by tool, outcome, kind of operation, person and dates. A call that did not finish stays visible so it can be reconciled.",
        ),
        guidedStep(
          "Check the connections below",
          "Each connected ChatGPT account is listed. Revoke one to cut its access straight away.",
        ),
      ],
    );
  }

  if (path === "/activity") {
    return content(
      "Activity",
      "Filter the audit log to find a movement, then export the filtered results if needed.",
      [
        guidedStep(
          "Set the filters you need",
          "Filter by item, action, and—where available—person. Enter From date and To date as dd/mm/yyyy, or use Today and Last 7 days.",
          '[data-help-target="transactions-filters"]',
          "Transaction filters",
        ),
        guidedStep(
          "Read a movement row",
          role === "Engineer"
            ? "Your view contains movements you made. Read Action, Quantity, From, To, Job, and Reason to understand what changed."
            : "The audit view includes who made the change as well as Action, Quantity, From, To, Job, and Reason.",
          '[data-help-target="transactions-results"]',
          "Transaction results",
        ),
        guidedStep(
          "Export the filtered log",
          "Select Export CSV to download all rows matching the item, action, person, and date filters. Transactions cannot be edited or deleted; correct a mistake with a new movement.",
          '[data-help-target="transactions-export"]',
          "Export CSV",
        ),
      ],
    );
  }

  if (path === "/locations") {
    return content(
      "Locations",
      isAdmin(role)
        ? "Find where things are on the map, and change the layout when the stockroom changes."
        : "Find where things are on the map.",
      [
        guidedStep(
          "Find a place or an item",
          "Type part of a name or code to fly to a place. Type an item's name and choose it to see which places hold it and how many each has.",
          '[data-help-target="locations-search"]',
          "Search",
        ),
        guidedStep(
          "Look around the map",
          "Drag to move around, pinch or scroll to zoom, and tap a place to see what is in it. Green has stock, amber is running low and grey is empty.",
          '[data-help-target="locations-map"]',
          "Map",
        ),
        ...(isAdmin(role)
          ? [
              guidedStep(
                "Change the map",
                "Press the pencil to edit. Add a place by name, or draw one on the map, then use the card that opens to rename or archive it. Moving or drawing shapes waits for Save, and Revert puts everything back.",
                '[data-help-target="locations-edit"]',
                "Edit button",
              ),
            ]
          : []),
      ],
    );
  }

  if (path.startsWith("/purchasing")) {
    return content(
      "Buying",
      "Turn what is running low into orders, send them from your own email, and receive deliveries into stock.",
      [
        guidedStep(
          "Raise an order",
          "Press New order, say which supplier it is for, then pick the parts and how many packs. It stays a draft until you have sent it.",
        ),
        guidedStep(
          "Start from what is low",
          "The Reorder tab lists every part below its minimum, grouped by who sells it. The quantity fills the gap, less anything already on order, rounded up to whole packs. Untick a part to leave it off, then create the draft orders.",
        ),
        guidedStep(
          "Send it yourself",
          "StockControl never contacts a supplier. Open a draft, check it, download the CSV or print it, send it from your own email, then press I have sent this order.",
        ),
        guidedStep(
          "Book in what arrives",
          "On the Buying board, press Confirm delivery on the order that arrived, then enter what actually came and what you paid each. Stock goes into the store you choose and the price becomes the part's last-paid cost.",
        ),
        guidedStep(
          "Tell it who sells what",
          "On the Suppliers tab, open a supplier and add the parts they sell, with the pack size and a typical price. Without that a low part shows under “No supplier set”.",
        ),
      ],
    );
  }

  if (path.startsWith("/reports")) {
    return content(
      "Reports",
      "Complete tables you can download as CSV or print. Opening a report changes nothing.",
      [
        guidedStep(
          "Choose the dates",
          "Materials used on each job, What gets used and Every stock change take a start and end date. They start with the last 90 days.",
        ),
        guidedStep(
          "A part with no cost is flagged",
          "Anything with no usual cost and no last-paid cost is left out of a total and says so, rather than being counted as free.",
        ),
        guidedStep(
          "Download or print",
          "Download CSV gives every row, not just the ones on screen, with the totals as the last line. Print gives a clean page without the menu.",
        ),
      ],
    );
  }

  if (path === "/assistant") {
    return content(
      "Assistant",
      "Ask about your stock in your own words, and ask for changes that you then confirm.",
      [
        guidedStep(
          "Ask like you would ask a colleague",
          "Type a question such as “What are we running low on?”. Suggestions only fill in the message box. Nothing goes to the AI until you press Send, and the page says which provider it goes to.",
        ),
        guidedStep(
          "Check what it looked up",
          "Select “Looked at…” above an answer to see the lookups it made. Looking things up is free.",
        ),
        guidedStep(
          "Nothing changes until you confirm",
          "If you ask for a change, it appears as a Proposed change card with real names and quantities. Press Confirm to make it, or Cancel. It lapses after 15 minutes.",
        ),
        guidedStep(
          "Your chats are private",
          "Select the chat name at the top to find an old chat by name. Only you can see them, you can delete one at any time, and they are removed after 90 days.",
        ),
      ],
    );
  }

  if (path === "/billing") {
    return content(
      "Costs",
      "See what hosting and AI cost over the last month and where the money is going.",
      [
        guidedStep(
          "Read the headline figures first",
          "The four tiles at the top give the last month's total, hosting and AI separately, and where the current period is forecast to finish. Every figure is an estimate, not an invoice.",
        ),
        guidedStep(
          "Start with “How to spend less”",
          "The advice is worked out from your own figures. Only savings that can be calculated from recorded usage show an amount; the rest say what to check and why.",
        ),
        guidedStep(
          "Use the tables for exact values",
          "Each chart has a table of the same numbers. The service table shows which part of StockControl each dollar belongs to, split by memory, processor, network and storage.",
        ),
        guidedStep(
          "Refresh when you have changed something",
          "Figures are kept for ten minutes so the page stays quick. Refresh fetches them again, at most once a minute. Opening this page never makes an AI request.",
        ),
      ],
    );
  }

  if (path === "/team") {
    if (!isAdmin(role)) {
      return content("Team & access", "Account access is managed by Admin users.", [
        guidedStep(
          "Ask an Admin to make an access change",
          "An Admin manages accounts, roles, and access. If a section or action is missing, ask an Admin to review your account rather than using someone else’s credentials.",
        ),
        guidedStep(
          "Keep your sign-in private",
          "Use only your own username and password. Every stock movement is recorded against the person who performed it.",
        ),
      ]);
    }

    return content(
      "Team & access",
      "Find a person, update access, and preserve the history attached to their account.",
      [
        guidedStep(
          "Find a person",
          "Search by name, username, email, or role. Select a person’s name to open the account and review their work.",
          '[data-help-target="team-search"]',
          "Team search",
        ),
        guidedStep(
          "Add a person when they need access",
          "Select Add person, enter Username, Name, Role, and Initial password, then select Add person again. A work email is optional. Give the initial password to the person securely.",
          '[data-help-target="team-new-user"]',
          "Add person",
        ),
        guidedStep(
          "Change access deliberately",
          "Use the role selector or Active switch in the table, review the confirmation dialog, and confirm. You cannot disable yourself; disable accounts with history instead of deleting them.",
          '[data-help-target="team-results"]',
          "Team table",
        ),
      ],
    );
  }

  if (path.startsWith("/team/")) {
    return content(
      "User details",
      "Use the account form and activity panels to understand and manage one person.",
      [
        guidedStep(
          "Update account details",
          isAdmin(role)
            ? "Edit Username, Work email, Name, Role, or Account is active, then select Save changes. Emptying the email removes it. You cannot change your own role or disable yourself."
            : "This page is Admin-only. Ask an Admin to update account details or review a colleague’s activity.",
          isAdmin(role) ? '[data-help-target="user-details-form"]' : undefined,
          isAdmin(role) ? "Details form" : undefined,
        ),
        guidedStep(
          "Review the person’s work",
          "Recent activity shows stock movements. Open reservations shows set aside, taken to site, and still-to-take quantities. Stock requests shows their demand.",
          '[data-help-target="user-activity"]',
          "Activity and reservations",
        ),
        guidedStep(
          "Open the filtered audit log",
          "Select See the full log to open Transactions filtered to this person. Delete account is only available when no stock activity exists; otherwise disable the account.",
          '[data-help-target="user-full-log"]',
          "See the full log",
        ),
      ],
    );
  }

  if (path === "/profile") {
    return content(
      "Profile",
      "Change the photo shown beside your name; account identity and role are managed by an Admin.",
      [
        guidedStep(
          "Choose a profile photo",
          "Select Choose photo, pick a PNG or JPEG, and wait for the saved confirmation. The new photo appears in the navigation and team records.",
          '[data-help-target="profile-photo"]',
          "Choose photo",
        ),
        guidedStep(
          "Remove a photo if needed",
          "Select Remove to return to your initials. Your username, work email, name, and role cannot be changed on this page.",
          '[data-help-target="profile-remove"]',
          "Remove photo",
        ),
      ],
    );
  }

  if (path === "/loading") {
    return content("Loading", "The page is waiting for data from StockControl.", [
      guidedStep(
        "Wait for the page to finish",
        "Keep the page open while the loading indicator is visible. Do not submit the same action repeatedly while a button is busy.",
      ),
      guidedStep(
        "Retry or go back to Home",
        "If loading does not finish, select Try again when available. If the problem continues, go to Home and open the page again.",
        '[role="alert"]',
        "Page status",
      ),
    ]);
  }

  if (path === "/error") {
    return content(
      "Application error",
      "The page could not complete its request; a loading error does not change stock.",
      [
        guidedStep(
          "Try the page request again",
          "Select Try again on the error message when it is available. If the request succeeds, the page will reload its data.",
          '[role="alert"]',
          "Error message and retry",
        ),
        guidedStep(
          "Report a repeated problem",
          "Return to a working page and select Report an issue in your account menu. Include the page, the action you took, and the error text.",
        ),
      ],
    );
  }

  if (path === "/not-found" || path === "*") {
    return content("Page not found", "This address does not match a StockControl page or record.", [
      guidedStep(
        "Return to a known page",
        "Use Home or the menu, then search for the item, job, or person again instead of editing the address manually.",
      ),
      guidedStep(
        "Check the link",
        "If someone sent you the link, ask them to confirm it. A missing page does not change inventory or job stock.",
      ),
    ]);
  }

  return genericContent;
}
