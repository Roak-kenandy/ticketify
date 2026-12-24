import type { Screen } from "@/lib/permissions";

export type HelpAudience = {
  /** Shown when the person can open any of these screens. */
  screens?: Screen[];
  /** Stock holder (supervisor). */
  holder?: boolean;
  /** Store staff who are not stock holders. */
  storeOnly?: boolean;
  /** Field technician app. */
  field?: boolean;
  /** Users or full access. */
  admin?: boolean;
};

export type HelpBlock =
  | { type: "p"; text: string }
  | { type: "h"; text: string }
  | { type: "steps"; items: string[] }
  | { type: "list"; items: string[] }
  | { type: "note"; tone: "info" | "warning"; text: string };

export type HelpCategory =
  | "start"
  | "operations"
  | "field"
  | "reports"
  | "finance"
  | "inventory"
  | "provisioning"
  | "administration"
  | "roles"
  | "faq";

export type HelpArticle = {
  slug: string;
  title: string;
  summary: string;
  category: HelpCategory;
  audience?: HelpAudience;
  updated: string;
  related: string[];
  blocks: HelpBlock[];
};

export const HELP_CATEGORIES: { id: HelpCategory; label: string }[] = [
  { id: "start", label: "Getting started" },
  { id: "operations", label: "Operations" },
  { id: "field", label: "Field technician" },
  { id: "reports", label: "Reports" },
  { id: "finance", label: "Finance" },
  { id: "inventory", label: "Inventory" },
  { id: "provisioning", label: "Provisioning" },
  { id: "administration", label: "Administration" },
  { id: "roles", label: "Role guides" },
  { id: "faq", label: "FAQ and troubleshooting" },
];

const UPDATED = "9 December 2026";

function article(entry: Omit<HelpArticle, "updated"> & { updated?: string }): HelpArticle {
  return { updated: UPDATED, ...entry };
}

function screenArticle(
  slug: string,
  title: string,
  category: HelpCategory,
  screen: Screen,
  summary: string,
  blocks: HelpBlock[],
  related: string[] = [],
): HelpArticle {
  return article({
    slug,
    title,
    summary,
    category,
    audience: { screens: [screen] },
    related: ["navigation", ...related],
    blocks,
  });
}

export const HELP_ARTICLES: HelpArticle[] = [
  article({
    slug: "introduction",
    title: "What mPro is for",
    summary: "Office dispatch, field work, stock, finance, and provisioning in one application.",
    category: "start",
    related: ["navigation", "roles", "first-time"],
    blocks: [
      { type: "p", text: "mPro is Medianet's operations application. Office staff use it to see tickets, watch technicians, dispatch work, review stock and payments, and read provisioning. Technicians use the field app, on the same sign-in, to work the tickets assigned to them." },
      { type: "p", text: "Help & Documentation is its own item in the office sidebar, under Help. It is not part of Inventory. In the field app it is Help & Documentation in the menu. Search covers every article your role is allowed to open." },
      { type: "list", items: [
        "Operations: live map, the two dashboards, the operations board, and auto-assign.",
        "Field technician: tickets, signal, stock you were given, reviews, account, and location tracking.",
        "Reports: the master report and ticket aging.",
        "Finance: collected payments and the paid-payments report.",
        "Inventory: consumption, stock and hand-outs, the stock report, and the item catalogue.",
        "Provisioning: the office log of INCA runs started from a field ticket.",
        "Administration: the team, users, roles, and your own settings.",
      ] },
    ],
  }),
  article({
    slug: "navigation",
    title: "Finding your way around",
    summary: "The office sidebar, the field menu, and what a missing screen means.",
    category: "start",
    related: ["introduction", "settings", "roles"],
    blocks: [
      { type: "h", text: "Office" },
      { type: "p", text: "After you sign in on a computer, the left sidebar is grouped: Operations, Reports, Finance, Inventory, Administration, and Help. You only see a group when your role can open at least one screen in it. Help & Documentation is always there." },
      { type: "p", text: "Your name at the bottom opens Help & Documentation, Settings, the theme, and Sign out. Collapsing the sidebar keeps the icons. The map, boards, and reports do not share one list of tickets: each screen has its own job." },
      { type: "h", text: "Field app" },
      { type: "p", text: "Technicians open Technician app, or land in the field home. The menu is Dashboard, My tickets, Service Tools, My stock, Reviews, Account, Help & Documentation, and Location tracking. Service Tools holds Signal check and Re-provision. The full INCA actions stay on the ticket. Medianet and Ooredoo work are switched from the field home, not from the office dashboards." },
      { type: "note", tone: "info", text: "A screen missing from the sidebar is one your role cannot open. Settings cannot add it. An administrator adds it under Roles & permissions." },
    ],
  }),
  article({
    slug: "roles",
    title: "Roles and permissions",
    summary: "Screens, levels, and the capabilities that change stock and field work.",
    category: "start",
    related: ["role-admin", "role-supervisor", "role-store", "role-technician", "role-office"],
    blocks: [
      { type: "p", text: "Each person has one role. The role is a name your organisation chooses, such as a finance role or a supervisor role. What it can do is the screens on it, each at view, edit, or delete, plus up to four capabilities." },
      { type: "list", items: [
        "Full access opens every screen and is the only way to open Roles & permissions. Built-in full-access roles stay that way.",
        "Field technician puts the person in the auto-assign pool, limits them to their own tickets, and lets them hold the stock they were given.",
        "Stock holder receives stock from the store and hands it to technicians. In day-to-day work this is the supervisor.",
        "Store issues stock to stock holders and records returns. Store without stock holder is the store team. Stock holder plus store is the supervisor who also draws stock for themselves.",
      ] },
      { type: "p", text: "View lets you open a screen. Edit lets you change it. Delete is the higher level where a screen uses it. Giving someone the Stock screen without Stock holder or Store does not let them issue stock. The stock page checks the capability as well as the screen." },
      { type: "note", tone: "warning", text: "There is no separate Storekeeper role name in the product. Store staff are anyone whose role has the Store capability. Use the Store guide." },
    ],
  }),
  article({
    slug: "first-time",
    title: "First day",
    summary: "What to open first, for any role.",
    category: "start",
    related: ["navigation", "settings", "roles"],
    blocks: [
      { type: "steps", items: [
        "Sign in with the work email and the password an administrator gave you. If you cannot sign in, ask them to reset it. There is no self-service reset on the sign-in page.",
        "Open Settings if you want a different start page, theme, text size, or density. That choice is yours. It does not change your role.",
        "Read the sidebar. Those are the only office screens you can use. Then open the role guide that matches your job.",
        "Technicians should open the field app, confirm Location tracking if dispatch needs to see them, and work only the tickets assigned to them.",
      ] },
    ],
  }),
  article({
    slug: "settings",
    title: "Settings",
    summary: "Theme, start page, density, and sign-out. Not permissions.",
    category: "start",
    related: ["navigation", "first-time"],
    blocks: [
      { type: "p", text: "Settings is under your name. It stores how mPro looks for you: light, dark, or system theme, text size, density, and whether the sidebar starts collapsed." },
      { type: "steps", items: [
        "Open your name, then Settings.",
        "Pick a theme. System follows this device.",
        "Choose a start page only from the ones your role can already open: Live map, Operations board, Finance overview, or Inventory consumption.",
        "Use Reset if you want the defaults back. Sign out ends the session on this browser.",
      ] },
      { type: "note", tone: "info", text: "Settings never grants a screen. A start page you cannot see is not listed." },
    ],
  }),

  screenArticle("live-map", "Live map", "operations", "live_map", "Where technicians are, when they are sharing location.", [
    { type: "p", text: "Live map is the home screen for people who have it. It shows technicians who are sharing location from mPro Location Tracker. It does not place someone who has tracking off, who is offline, or whose phone has not sent a point." },
    { type: "steps", items: [
      "Open Live map from Operations.",
      "Search the technician list, or filter by status.",
      "Select a technician to open details: contact, workload, assigned requests, and customer reviews.",
      "Use Fit all technicians to bring every shared position into view.",
      "If a route is available, play it, pause it, change the speed, or exit playback.",
    ] },
    { type: "note", tone: "info", text: "The map picture comes from OpenFreeMap, using OpenStreetMap data. There is no map key. If those tiles are unavailable the map area stays empty, and the technician list still loads." },
  ], ["field-tracking", "faq-map"]),

  screenArticle("medianet-dashboard", "Medianet Dashboard", "operations", "dashboard", "Open Medianet ticket work, by team.", [
    { type: "p", text: "Medianet Dashboard and Ooredoo Dashboard are separate. Opening one does not change the other, and neither one edits a field ticket." },
    { type: "list", items: [
      "Pending: open tickets that are assigned or in progress.",
      "No response: tickets marked that way, when that count is available.",
      "Payment pending: a payment is still outstanding.",
      "Rescheduled: the visit was moved.",
    ] },
    { type: "steps", items: [
      "Open Medianet Dashboard.",
      "Choose a team, or All. The choice is remembered on this browser.",
      "Search a ticket. Open comments from the row when you only need to read them.",
      "Leave the page open if you want the automatic refresh, about once a minute, or press Refresh.",
    ] },
    { type: "note", tone: "info", text: "Assigning a ticket is not done here. Auto-assign offers work. The assigned technician works the ticket in the field app." },
  ], ["ooredoo-dashboard", "operations-board"]),

  screenArticle("ooredoo-dashboard", "Ooredoo Dashboard", "operations", "dashboard", "Open Ooredoo ticket work, separate from Medianet.", [
    { type: "p", text: "This board lists Ooredoo tickets only. Filter by technician or by queue. Both filters are remembered on this browser. The list refreshes about once a minute." },
    { type: "steps", items: [
      "Open Ooredoo Dashboard.",
      "Narrow the list with the technician filter, the queue filter, or the ticket search.",
      "Read comments from the row. Refresh if you need the list immediately.",
    ] },
    { type: "note", tone: "warning", text: "Viewing this dashboard does not let you change the Ooredoo ticket. Status, queue, category, assignment, serial, and address are changed by the assigned technician on the field ticket." },
  ], ["medianet-dashboard", "field-ticket"]),

  screenArticle("operations-board", "Operations board", "operations", "operations_board", "Fault, new connection, and relocation work by region.", [
    { type: "p", text: "The board is a live picture of three work types: Fault, New Connections, and Relocation. Other queues are hidden. Regions are Malé Access, Hulhumalé Access, and Transport · Last Mile. Each region shows unassigned, assigned, and in progress." },
    { type: "steps", items: [
      "Open Operations board.",
      "Read the region cards and the technician counts: online, busy, offline, and how many are eligible for auto-assign.",
      "The board refreshes about every 30 seconds. Use the expand control when you want the board full screen.",
    ] },
    { type: "p", text: "The board shows whether automatic assignment is on. Changing that, or choosing who receives the next ticket, is done on Auto-assign, not on this board." },
  ], ["auto-assign", "live-map"]),

  screenArticle("auto-assign", "Auto-assign", "operations", "auto_assign", "Offer Fault, New Connections, and Relocation tickets to technicians.", [
    { type: "p", text: "Auto-assign sends new tickets in a chosen category to a technician in that ticket's team. Everything else stays for manual dispatch. Other ticket types are always manual. A view-only role can read this page and cannot change it." },
    { type: "h", text: "Turn it on" },
    { type: "steps", items: [
      "Open Auto-assign.",
      "Turn Automatic assignment on and confirm. Turning it off leaves every ticket for manual dispatch.",
      "Set each category to Auto or Manual: Fault, New Connections, and Relocation.",
      "Turn on only the regions that should receive automatic offers. A technician is matched only to tickets in their own team.",
      "Choose the rule: Balanced (workload and distance), Least busy first, or Nearest first.",
    ] },
    { type: "h", text: "Run and review" },
    { type: "steps", items: [
      "Preview shows what the next run would do. It does not assign.",
      "Run now assigns immediately. The scheduler also checks about every minute while automatic assignment is on.",
      "Waiting tickets stay in the pool. The reason is either no technician online or everyone at the job limit. Supervisors are notified. Dispatch those by hand or bring a technician online.",
      "The assignment list is the history. A later run does not rewrite tickets that are already assigned.",
    ] },
  ], ["operations-board", "field-tickets"]),

  screenArticle("technician-app", "Field app", "field", "technician_app", "The phone layout for a technician's own work.", [
    { type: "p", text: "The field app is the technician workspace. Dashboard is the home and can switch between Medianet and Ooredoo. My tickets is the work list. Service Tools is Signal check and Re-provision: one reads an ONT level, the other re-registers an ONT already on the customer. New connection, replacement, and relocation stay on the ticket. My stock is only what a supervisor handed over, or recorded as already with you. Reviews are customer reviews of your work. Account is your profile, password, and notification choice. Location tracking is the link to mPro Location Tracker." },
    { type: "p", text: "You work a ticket that is assigned to you. A helper can add notes and photos. Closing stays with the primary technician. You cannot issue stock to yourself and you cannot see another technician's stock." },
    { type: "p", text: "How INCA works, Inventory on a ticket, and Charges and payment are the three guides for a job. Inventory is what you fitted. Charges is what the customer pays. They are different screens." },
  ], ["field-tickets", "field-ticket", "field-signal", "field-tracking"]),

  article({
    slug: "field-tickets",
    title: "My tickets",
    summary: "Find the job assigned to you.",
    category: "field",
    audience: { field: true },
    related: ["field-ticket", "technician-app"],
    blocks: [
      { type: "steps", items: [
        "Open the field app and choose Medianet or Ooredoo. The two lists are not the same work.",
        "Open My tickets. Use the type tabs and the search (ticket number or customer name).",
        "Open the ticket. The header shows the number, queue, and stage.",
      ] },
      { type: "note", tone: "info", text: "The office dashboards are a view for other roles. Your changes happen on the ticket, not on those dashboards." },
    ],
  }),
  article({
    slug: "field-ticket",
    title: "Work a ticket",
    summary: "Notes, photos, schedule, charges, inventory, INCA, and closing.",
    category: "field",
    audience: { field: true },
    related: ["field-tickets", "field-inca", "field-inventory", "field-charges", "field-signal"],
    blocks: [
      { type: "p", text: "The actions along the bottom depend on the ticket. You see them when you are allowed to edit and the ticket is in the right state." },
      { type: "list", items: [
        "Call dials the customer number on the ticket. On a Medianet ticket, Device code is the code on the customer's CRM device.",
        "Schedule sets a visit on a Medianet ticket.",
        "INCA changes the customer's service. Read How INCA works before you start one. Recommended is the action for this job.",
        "Inventory records materials you fitted from your own stock. It is not the customer's bill.",
        "Charges, on an in-progress Medianet ticket, is the customer's bill: items, invoice, then the payment link. You do not type a Bank of Maldives receipt.",
        "No response marks a Medianet ticket when the customer cannot be reached. Clear No response before closing.",
        "Last Mile sends cabling to Transport. You continue after Transport completes it. While it is in progress the ticket tells you to wait.",
      ] },
      { type: "h", text: "Notes, photos, and helpers" },
      { type: "p", text: "Add a note or a photo from the ticket. On an Ooredoo ticket the note and the photo are also sent to Ooredoo. If the page says something went wrong, the note was not saved. The box stays open so you can send it again." },
      { type: "p", text: "On a Medianet ticket the primary technician can add a helper. One customer review credits both. The helper can add notes and photos. Closing stays with the primary technician, and CRM actions stay with them." },
      { type: "h", text: "Ooredoo ticket fields" },
      { type: "p", text: "An Ooredoo ticket shows FMS ticket: TT status, queue, category, assigned to, and serial number. Change is on each row. The installation address can be edited when the ticket allows it. These changes are sent to Ooredoo. They are not edited from the Ooredoo Dashboard." },
      { type: "h", text: "Closing" },
      { type: "p", text: "Before closing lists what still blocks the close, with a shortcut to Inventory or INCA. The main button moves the ticket to the next stage. It stays disabled while Last Mile is blocking, or while No response must be cleared. A payment banner tells you when the customer has not paid the link yet." },
      { type: "note", tone: "warning", text: "If you change a PPPoE username or password that came from Ooredoo, you confirm that you verified the credentials. mPro does not store that password." },
    ],
  }),
  article({
    slug: "field-inca",
    title: "How INCA works",
    summary: "What INCA does on a ticket, the action to choose, and what to leave alone.",
    category: "field",
    audience: { field: true },
    updated: "13 December 2026",
    related: ["field-ticket", "field-inventory", "field-signal"],
    blocks: [
      { type: "p", text: "INCA is the network system. mPro does not change a customer's service by itself. You start that from INCA on the ticket assigned to you, while the ticket is in progress. The sheet only lists actions this ticket allows. Recommended for this ticket is the one that matches the job. Use that one." },
      { type: "h", text: "The actions" },
      { type: "list", items: [
        "New connection registers the ONT, creates the terminal node, attaches it, sets the package, and reads the optical level. The terminal node name is the Medianet device code, or the Ooredoo account number.",
        "ONT replacement swaps a faulty ONT and keeps the customer's existing service.",
        "Relocation moves the terminal node to the new address and keeps the package and PPPoE. Detect at the destination decides whether the same ONT stays or a new one is added on the new OLT.",
        "Signal check only reads the optical level. It does not register, replace, or move a service. Use it on the ticket when you need a before-and-after reading. Use the Signal check page when you only need a level and you are not changing the service.",
        "Re-provision searches the ONT already on the customer and shows the terminal node, package, and PPPoE. Start re-registers that device in INCA, waits until Todo is clear, then shows the optical level. It does not install a new ONT. Off a ticket, open Service Tools in the field menu and choose Re-provision.",
        "HM Phase 2 is on Medianet and Ooredoo tickets. Register the ONT on OLT-HM-PHS2, choose the device type, and add the terminal node. The identity and number are the device code. The terminal node name is the Medianet device code, or the Ooredoo account number. It does not set a package, PPPoE, or wait for optical info.",
      ] },
      { type: "h", text: "What you do" },
      { type: "steps", items: [
        "Open INCA on the ticket. Read Current service first: terminal node, ONT, package, and whether the connection is online.",
        "Choose the recommended action. Open Other INCA actions only when the work on site is actually different from the service request.",
        "For a new ONT or a replacement, choose an ONT from the list issued to you. If that list is empty, stop and ask your supervisor to hand you one. Do not type a serial you were not given.",
        "Power the ONT and connect the fibre, then Detect. Confirm the OLT and the model on the screen before you start. INCA can only finish when the OLT sees the ONT.",
        "Fill only the fields that action asks for. A PPPoE password is sent to INCA and is not saved in mPro. If you change a username or password that came from Ooredoo, confirm that you verified it.",
        "If the screen asks New client or Same client, follow what it says about the ID. Same client adds another terminal node under an ID that is already in INCA. New client is only for an ID that is not in INCA.",
        "Start the action and stay on the progress screen. The stages are Validating, Registering ONT, Terminal node and package, Waiting for INCA, then Optical info.",
        "When it succeeds, read the result. If it installed an ONT, open Inventory and record that same serial. If the result names a recovered ONT, hand that old unit to your supervisor. Do not record the old serial as the one you installed.",
      ] },
      { type: "h", text: "What you do not do" },
      { type: "list", items: [
        "Do not start an action while the screen says INCA is unreachable. The ticket stays waiting until INCA is back. Use Retry on that banner.",
        "Do not skip an action marked Required, and do not pick a different action to get around it.",
        "Do not install an ONT that is not in your issued stock.",
        "Do not start a second run of the same action while one is in progress. Open the run that is already in progress.",
        "Do not press Retry on a run that succeeded. Retry appears on a failed run, and it continues from where INCA stopped. Finished steps are not done again. If it asks, type the PPPoE password again. It is still not saved.",
        "Do not keep starting new actions when the stage says Waiting for INCA. mPro is waiting for INCA. If there is no optical reading, the OLT does not see the ONT. Check power and fibre on site, then read the level again.",
        "Do not turn on New ONT installed on a relocation unless you actually fitted a different ONT.",
        "Do not write a password in a note. mPro does not store it.",
      ] },
      { type: "note", tone: "warning", text: "A succeeded INCA run is the network change. It does not by itself record the ONT on the ticket. Record that serial in Inventory before you close." },
    ],
  }),
  article({
    slug: "field-inventory",
    title: "Inventory on a ticket",
    summary: "Record what you fitted, or confirm that you fitted nothing.",
    category: "field",
    audience: { field: true },
    updated: "10 December 2026",
    related: ["field-ticket", "field-inca", "field-charges"],
    blocks: [
      { type: "p", text: "Inventory is the materials used on this job. It is not the customer's bill. The bill is Charges. You can record only items a supervisor handed to you, or items already recorded as with you. My stock is that list. A ticket cannot use stock that was never given to you." },
      { type: "h", text: "Items used" },
      { type: "steps", items: [
        "Open Inventory on the ticket. Check the SR number and the customer before you add anything.",
        "Choose Items used.",
        "Tap Add item and pick something you hold. You will not see items that are not in your stock.",
        "For cable, a box, or any quantity item, enter how many you used. You cannot enter more than you hold.",
        "For an ONT, choose the serial you were issued, or scan that same serial. A serial that is not yours is refused. A serial already on this ticket cannot be added again.",
        "Add a remark when the item asks for one.",
        "Review consumption, then Confirm and post. The items then show under Recorded on this ticket.",
      ] },
      { type: "p", text: "After a successful INCA install, Inventory may already list that ONT. Check the serial, then post it. Do not add the same serial a second time." },
      { type: "h", text: "No inventory used" },
      { type: "steps", items: [
        "Choose No inventory used only when you fitted nothing on this job.",
        "Tap Confirm none used.",
      ] },
      { type: "p", text: "If items are already recorded, No inventory used stays off. Reverse those lines first, then confirm that nothing was used." },
      { type: "h", text: "A wrong line" },
      { type: "p", text: "Reverse the posted line. The original stays in the history as reversed, so the ticket still shows what happened. You cannot delete it. On a closed ticket, Inventory is locked. Ask the inventory team for a correction." },
      { type: "h", text: "What you do not do" },
      { type: "list", items: [
        "Do not record stock you were not given. Ask your supervisor to hand it to you first.",
        "Do not use Inventory to charge the customer. Priced items go in Charges.",
        "Do not skip Inventory when Before closing still points to it. The ticket cannot close until you post the items or confirm that none were used.",
        "Do not record the old ONT from a replacement as the one you installed. Record the new serial. Hand the recovered unit to your supervisor.",
      ] },
    ],
  }),
  article({
    slug: "field-charges",
    title: "Charges and payment",
    summary: "Build the customer's invoice and wait for the bank to confirm it.",
    category: "field",
    audience: { field: true },
    updated: "10 December 2026",
    related: ["field-ticket", "field-inventory"],
    blocks: [
      { type: "p", text: "Charges is the customer's bill on an in-progress Medianet ticket. It is separate from Inventory. Inventory is what you fitted. Charges are the priced items on the invoice. The screen has three steps: Items, Invoice, and Payment." },
      { type: "h", text: "What you do" },
      { type: "steps", items: [
        "Open Charges. Tick each charge item and set the quantity. For an ONT, tick the ONT type that was installed. If the list says no charge items are configured, stop and ask an admin. You cannot type your own price.",
        "Check the customer mobile. The pay-link SMS goes to that number. If you change it, tick send to this number instead of the contact number.",
        "Review invoice. Read each line, the GST, and the total due.",
        "Create invoice and send pay link. The customer receives an SMS with the charges and a secure pay link.",
        "Leave the screen on Waiting for payment. The customer pays from the link. Use Check payment status if you need to look now. To send the link again, check the mobile number, change it if someone else is paying, then use Resend SMS link.",
        "Payment received means Bank of Maldives confirmed it. You can finish and close, or create another payment on the same ticket.",
      ] },
      { type: "h", text: "What you do not do" },
      { type: "list", items: [
        "Do not mark the payment as paid yourself, and do not type a Bank of Maldives receipt. The bank confirmation is the only paid status.",
        "Do not close the ticket while it still says the customer has not paid.",
        "Do not put cable, boxes, or an ONT serial into Charges. Those belong in Inventory.",
        "Do not send the link to a different number unless you have ticked that you mean to.",
      ] },
      { type: "note", tone: "info", text: "Still waiting for the customer to pay means the bank has not confirmed it yet. Resend the SMS if the customer cannot find the link. Do not create a second invoice for the same charge while the first one is still waiting." },
    ],
  }),
  article({
    slug: "field-signal",
    title: "Signal check",
    summary: "Read a live ONT level from INCA.",
    category: "field",
    audience: { field: true },
    related: ["field-inca", "field-ticket"],
    blocks: [
      { type: "steps", items: [
        "Open Service Tools, then Signal check.",
        "Scan the ONT serial or type it, then run the check. It can take a little while because it asks INCA.",
      ] },
      { type: "p", text: "No reading means the OLT does not currently see that ONT. Power and fibre have to be right on site before a level can appear. Signal check does not register or replace an ONT. When the job changes the service, use INCA on the ticket. How INCA works covers which action to choose and what to leave alone." },
    ],
  }),
  article({
    slug: "field-reprovision",
    title: "Re-provision",
    summary: "Re-register an ONT that is already on the customer.",
    category: "field",
    audience: { field: true },
    related: ["field-inca", "field-signal", "field-ticket"],
    blocks: [
      { type: "steps", items: [
        "Open Service Tools, then Re-provision.",
        "Scan the ONT serial or type it, then search. The page shows the terminal node, package, and OLT before anything is changed.",
        "Start re-registers that device in INCA, waits until Todo is clear, then shows the optical level.",
      ] },
      { type: "p", text: "This is the same re-provision action as on a ticket. It does not install a new ONT and it does not replace the service. Use it when the ONT is already on the customer and needs to be re-registered. Use INCA on the ticket when the job is a new connection, a replacement, or a relocation." },
    ],
  }),
  article({
    slug: "field-tracking",
    title: "Location tracking",
    summary: "Let dispatch see you on the live map.",
    category: "field",
    audience: { field: true },
    related: ["live-map", "field-account"],
    blocks: [
      { type: "p", text: "The live map only shows a position the phone has sent. Location tracking in the field app tells you whether you are sharing, and gives you the device identifier for mPro Location Tracker." },
      { type: "steps", items: [
        "Be on shift. Offline means you are not sharing.",
        "Open Location tracking. If sharing is off, turn it on in mPro Location Tracker and enter the device identifier shown here.",
        "Copy the identifier into the tracker. Refresh this page to see whether a location is arriving.",
        "Create a new device identifier only when you mean to replace the old one. The tracker must then use the new identifier.",
      ] },
      { type: "note", tone: "warning", text: "Not receiving your location means the phone has not sent a recent point. The map will not draw a guess." },
    ],
  }),
  article({
    slug: "field-reviews",
    title: "Reviews",
    summary: "Customer reviews of your own work.",
    category: "field",
    audience: { field: true },
    related: ["technician-app"],
    blocks: [
      { type: "p", text: "Reviews lists what customers said about your jobs. It is your list. A helper on a Medianet ticket shares the review credit with the primary technician. You do not answer the review from this screen." },
    ],
  }),
  article({
    slug: "field-account",
    title: "Account",
    summary: "Your profile, password, and job notifications.",
    category: "field",
    audience: { field: true },
    related: ["field-tracking", "settings"],
    blocks: [
      { type: "p", text: "Account shows your name, presence, email, phone, and role. Presence (including a busy comment) is what dispatch reads." },
      { type: "steps", items: [
        "Change password opens a separate page. Use it when an administrator gave you a temporary password.",
        "mPro Location Tracker opens Location tracking.",
        "Job notifications, when you allow them, alert you to a new job while the field app is open.",
        "Call support uses the number on the page. Sign out ends the session.",
      ] },
    ],
  }),

  screenArticle("master-report", "Master report", "reports", "master_report", "Export Medianet service requests and Ooredoo tickets.", [
    { type: "steps", items: [
      "Open Master report.",
      "Choose Medianet or Ooredoo. Medianet is the CRM service requests. Ooredoo is the FMS tickets.",
      "Set From and To. To cannot be before From.",
      "Choose the area and the ticket type, then apply the filters.",
      "Use the quick search to narrow the rows already loaded.",
      "Export to Excel when the table has rows. The file is for use outside mPro. Exporting does not change tickets.",
    ] },
    { type: "p", text: "Ooredoo uses the FMS ticket list: ticket number, account, status, queue, category, assignee, and dates." },
  ], ["ticket-aging"]),

  screenArticle("ticket-aging", "Ticket aging", "reports", "ticket_aging", "How long open tickets have been waiting.", [
    { type: "steps", items: [
      "Open Ticket aging.",
      "Choose a team and a queue.",
      "Select Show aging. The result is the age of open tickets in that queue.",
      "Download CSV for that same team and queue.",
      "Read the stage totals beside it. They are grouped by team.",
    ] },
    { type: "p", text: "This is a report. Closing a ticket is done by the assigned technician in the field app." },
  ], ["master-report", "medianet-dashboard"]),

  screenArticle("finance", "Finance overview", "finance", "finance_overview", "What Bank of Maldives has confirmed, and what is still unpaid.", [
    { type: "p", text: "Finance overview shows amounts in MVR: what has been collected, the net excluding GST, and payment links customers have not paid. Recent receipts appear after Bank of Maldives confirms them." },
    { type: "steps", items: [
      "Open Finance overview.",
      "Read the totals and the pending payment links. Refresh if the finance service was slow.",
      "Open Paid payments report for the longer list and the Excel export.",
    ] },
    { type: "note", tone: "info", text: "Staff do not mark a customer payment as paid by typing a receipt. The customer pays the link. The report updates when the bank confirms it." },
  ], ["payments"]),

  screenArticle("payments", "Paid payments", "finance", "payments", "Items customers have paid for.", [
    { type: "p", text: "The Payments screen is the paid-payments report. It includes items Bank of Maldives has confirmed. Unpaid, expired, and cancelled payment links are not in this list." },
    { type: "steps", items: [
      "Open Payments, or use Paid payments report from Finance overview.",
      "Search by ticket, invoice, receipt, bank reference, or local id, and set the paid-date range.",
      "Export to Excel when the table has rows.",
    ] },
  ], ["finance", "field-ticket"]),

  screenArticle("consumption", "Consumption", "inventory", "inventory_consumption", "Materials recorded on service requests.", [
    { type: "p", text: "Consumption is the history of items technicians posted on tickets. It is not Stock & hand-outs. Stock is what people hold. Consumption is what was used. Customer ID is the CRM customer code on a Medianet ticket, and the Ooredoo account number on an Ooredoo ticket. An Ooredoo SR is the FMS ticket id." },
    { type: "steps", items: [
      "Open Consumption.",
      "Filter by the fields on the page, including service type, INCA action, area, and status.",
      "Export CSV or Excel. An empty table cannot be exported.",
    ] },
    { type: "p", text: "A correction is an adjustment or a reversal. The original line is not deleted. A serial that is already on a ticket cannot be removed from stock until that consumption line is reversed." },
  ], ["stock", "item-master"]),

  screenArticle("stock", "Stock & hand-outs", "inventory", "stock", "What the store issues, supervisors hold, and technicians receive.", [
    { type: "p", text: "Stock & hand-outs is the working stock page. In hand is the current balance. The issue log is who gave what to whom. Serial tracking follows each ONT. Issues and returns lists the movements." },
    { type: "h", text: "Who sees which button" },
    { type: "list", items: [
      "A supervisor's main button is Give to a technician. Other stock actions holds Get stock from the store, Return stock to the store, and Adjust what a technician has.",
      "A supervisor who also has the store capability draws stock onto themselves, then hands it out.",
      "Store staff who are not stock holders see Issue to a supervisor and Record a return. They do not hand stock straight to a technician.",
    ] },
    { type: "p", text: "Remove sits on a row in In hand or Serial tracking, and only while that person still holds the item. A row with nothing in hand has no Remove button. The store cannot remove a serial a technician still holds. The supervisor takes it back first." },
    { type: "note", tone: "info", text: "The step-by-step articles for each stock action are in this same Inventory section." },
  ], ["get-stock", "give-stock", "bulk-ont", "stock-returns", "issue-to-supervisor"]),

  article({
    slug: "get-stock",
    title: "Get stock from the store",
    summary: "A supervisor takes items onto their own stock.",
    category: "inventory",
    audience: { holder: true },
    related: ["stock", "bulk-ont", "give-stock"],
    blocks: [
      { type: "p", text: "This puts items from the store onto you. It does not give them to a technician yet." },
      { type: "steps", items: [
        "Open Stock & hand-outs.",
        "Open Other stock actions, then Get stock from the store.",
        "Stay on A few items. Add the item, scan each ONT serial or enter a quantity, and add an optional slip reference.",
        "Choose Issue items. The issue log records the slip against you.",
      ] },
      { type: "note", tone: "info", text: "A serial already with someone, already on a ticket, or returned as faulty is refused. A new ONT serial is accepted and becomes yours." },
    ],
  }),
  article({
    slug: "bulk-ont",
    title: "Issue many ONTs from Excel",
    summary: "Upload a workbook instead of scanning each ONT.",
    category: "inventory",
    audience: { screens: ["stock"] },
    related: ["get-stock", "issue-to-supervisor", "stock"],
    blocks: [
      { type: "steps", items: [
        "Open Get stock from the store, or Issue to a supervisor if you are store staff.",
        "Choose Many ONTs from Excel.",
        "Download the template. On the ONTs sheet, delete the example row. Put the item code in the first column and the PON serial in the second. One ONT per row.",
        "Upload the .xlsx file. Read the preview. A problem row names the reason: unknown item code, not an ONT, duplicate serial, or a serial someone already holds.",
        "Fix the file and upload it again, or leave the problem rows out.",
        "Issue the ready ONTs. They are one slip. If the issue fails, none of that file is saved.",
      ] },
      { type: "note", tone: "warning", text: "The workbook is only for ONT serials, and only .xlsx. Quantities such as pigtail or cable stay under A few items. At most 500 rows are read." },
    ],
  }),
  article({
    slug: "give-stock",
    title: "Give stock to a technician",
    summary: "Hand out what you hold.",
    category: "inventory",
    audience: { holder: true },
    related: ["get-stock", "stock-returns"],
    blocks: [
      { type: "steps", items: [
        "Open Stock & hand-outs.",
        "Choose Give to a technician.",
        "Pick the technician. The list is what you still hold.",
        "Scan or tick the ONT serials, or enter a quantity that is not larger than your in-hand amount.",
        "Confirm the hand-out. Their My stock updates, and your in-hand goes down by the same amount.",
      ] },
      { type: "p", text: "You cannot hand out stock you do not hold. The store team does not use this button. They issue to a supervisor." },
    ],
  }),
  article({
    slug: "stock-returns",
    title: "Adjust a technician, return, and remove",
    summary: "The other stock actions, and when Remove appears.",
    category: "inventory",
    audience: { screens: ["stock"] },
    related: ["stock", "give-stock"],
    blocks: [
      { type: "h", text: "Adjust what a technician has" },
      { type: "p", text: "One screen shows what is already recorded on the technician. Leave keeps it there. Take back moves unused good items onto you. Add records more of an item they already have, or an item that was not in the system, and that stock is not taken from you. Remove deletes a wrong entry and asks for a reason. One confirm saves the changes. The issue log still shows a take-back, an already-held record, and a removal as separate lines." },
      { type: "h", text: "Return stock to the store" },
      { type: "p", text: "Sends what you hold back to the store, good or faulty. Store staff record a return the same way for a supervisor." },
      { type: "h", text: "Remove" },
      { type: "p", text: "Remove deletes a wrong entry and keeps the reason. On In hand, set Holder to the person who still has the item. If you already took a pigtail back, it is on your row. A quantity of zero has no Remove button." },
      { type: "note", tone: "warning", text: "A serial already posted on a ticket cannot be removed until that consumption line is reversed." },
    ],
  }),
  article({
    slug: "issue-to-supervisor",
    title: "Issue stock to a supervisor",
    summary: "The store path. Stock goes to a supervisor, not to a technician.",
    category: "inventory",
    audience: { storeOnly: true },
    related: ["bulk-ont", "stock"],
    blocks: [
      { type: "steps", items: [
        "Open Stock & hand-outs.",
        "Choose Issue to a supervisor and pick the supervisor.",
        "Add items one by one, or use Many ONTs from Excel for ONT serials.",
        "Issue. The supervisor then uses Give to a technician.",
      ] },
      { type: "p", text: "Record a return when stock comes back from a supervisor. You cannot remove a serial that a technician still holds." },
    ],
  }),

  screenArticle("stock-report", "Stock report", "inventory", "stock_report", "Issued, handed out, used, returned, and still in hand.", [
    { type: "p", text: "Stock report summarises what the store issued to supervisors, what they handed to technicians, what was used on tickets, what came back, and what everyone still holds. Changing a balance is done on Stock & hand-outs, not here." },
    { type: "steps", items: [
      "Open Stock report.",
      "Set the dates, technicians, and items, then apply.",
      "Export Issues & returns, or the summary as CSV or Excel.",
    ] },
  ], ["stock", "consumption"]),

  screenArticle("item-master", "Item master", "inventory", "item_master", "The catalogue of items that can be stocked and recorded.", [
    { type: "p", text: "Item master sets the name, code, category, stock unit, consumption unit, conversion, and whether the item is tracked by serial. ONT items are serial items. Cable and pigtails are quantities. You can only issue an item that is active here." },
    { type: "steps", items: [
      "Open Item master.",
      "Search by name or code, and filter by category. Show inactive when you need an item that was turned off.",
      "Add item, if your role can edit the catalogue. Open an item to change it.",
      "Deactivating an item stops new issues. It does not delete stock someone already holds.",
    ] },
  ], ["stock", "consumption"]),

  screenArticle("provisioning-log", "Provisioning log", "provisioning", "provisioning_log", "The office record of INCA runs started from a ticket.", [
    { type: "p", text: "A technician starts provisioning from INCA on an in-progress ticket. This screen is the office record: the ticket, the action, the technician, each stage, and the result. Passwords are never stored." },
    { type: "list", items: [
      "The ticket only offers actions its policy allows. The kinds are New connection, ONT replacement, Relocation, Signal check, Re-provision, and HM Phase 2.",
      "A new connection registers the ONT, creates the terminal node when it is missing, attaches the ONU, assigns the package, sets Connected, and reads optical info.",
      "A replacement swaps the ONT and keeps the service. A relocation moves the terminal node and keeps the package and PPPoE. Signal check reads the level.",
      "Stages you will see include validating, registering the ONT, applying the terminal node and package, waiting for an INCA todo, verifying optical info, then succeeded or failed.",
    ] },
    { type: "p", text: "A run that is waiting is waiting on INCA. If the OLT does not see the ONT, there is no optical reading and the task cannot finish. The log does not invent a signal. Retry after the ONT is visible to the OLT." },
  ], ["field-ticket", "field-signal", "faq-field"]),

  screenArticle("team-overview", "Team overview", "administration", "team_overview", "Account and role counts for the workforce.", [
    { type: "p", text: "Team overview shows user counts, role totals, and activity. It is the front door to Administration. Creating a person is Add user, which opens the same form as Users." },
    { type: "steps", items: [
      "Open Team overview.",
      "Refresh if the totals failed to load.",
      "Use Add user to create an account, or open Users and Roles & permissions from the sidebar for the full lists.",
    ] },
  ], ["users", "roles-screen"]),

  screenArticle("users", "Users", "administration", "users", "Create and edit staff accounts.", [
    { type: "p", text: "Users lists everyone with an mPro account. Search by name, and filter by role and by active or inactive." },
    { type: "steps", items: [
      "Add user. Enter the full name, work email, role, and a temporary password. The person signs in with that email and password, then changes it.",
      "Open a user to edit the profile. Per-user access changes are made on that page. The role still supplies the starting screens.",
      "Deactivate a user to block sign-in without deleting the account. Deleting is permanent. Deleting does not move stock they still hold. Take that stock back or return it first.",
    ] },
  ], ["roles-screen", "role-admin"]),

  article({
    slug: "roles-screen",
    title: "Roles & permissions",
    summary: "Where a full-access administrator changes what a role can open.",
    category: "administration",
    audience: { admin: true },
    related: ["roles", "users", "role-admin"],
    blocks: [
      { type: "p", text: "Roles & permissions is only on a full-access role. Each role has a name, a description, capabilities, and screen levels." },
      { type: "steps", items: [
        "Open Roles & permissions and select a role, or New role.",
        "Set the name and description. Built-in roles keep full access. Only their description can change.",
        "Turn on the capabilities this job needs: Full access, Field technician, Stock holder, Store.",
        "For a role that is not full access, set each screen to no access, view, edit, or delete.",
        "Save. People already signed in pick up the change on their next load. A field technician still needs the Technician app screen, or they cannot work tickets.",
      ] },
      { type: "note", tone: "warning", text: "Stock edit without Stock holder or Store does not allow issuing. The stock page checks both." },
    ],
  }),

  article({
    slug: "role-supervisor",
    title: "Supervisor guide",
    summary: "Stock holder: take stock from the store and give it to your technicians.",
    category: "roles",
    audience: { holder: true },
    related: ["stock", "get-stock", "give-stock", "bulk-ont", "stock-returns"],
    blocks: [
      { type: "p", text: "A supervisor is a stock holder. If the role also has Store, you draw stock onto yourself. If it does not, you request or receive it through the store team. Your daily stock action is Give to a technician." },
      { type: "list", items: [
        "Get stock from the store before you hand out an item you do not hold. Many ONTs can come from the Excel template.",
        "Other stock actions covers returns to the store, taking unused items back, and recording items a technician already had.",
        "You see your own stock and your technicians. After a take-back, Remove is on your row.",
        "Provisioning is started by the technician on the ticket. You can read the run under Provisioning log if your role includes that screen.",
      ] },
      { type: "p", text: "Any other sidebar item, such as a dashboard or a report, is there because your role includes that screen. Those screens are view or edit as the role says. They do not replace the field ticket." },
    ],
  }),
  article({
    slug: "role-store",
    title: "Store guide",
    summary: "The Store capability: issue to supervisors and record what comes back.",
    category: "roles",
    audience: { storeOnly: true },
    related: ["issue-to-supervisor", "bulk-ont", "item-master", "stock"],
    blocks: [
      { type: "p", text: "This is the store team. The product calls the capability Store. There is no separate role named Storekeeper. You issue stock to supervisors. They hand it to technicians." },
      { type: "list", items: [
        "Issue to a supervisor, one item at a time or many ONTs from Excel.",
        "Record a return when stock comes back.",
        "You cannot remove a serial a technician still holds, and you do not use Give to a technician.",
        "Item master is yours when the role includes it. Consumption and the stock report are yours when those screens are on the role.",
      ] },
    ],
  }),
  article({
    slug: "role-technician",
    title: "Technician guide",
    summary: "INCA, inventory, charges, and the rest of a job assigned to you.",
    category: "roles",
    audience: { field: true },
    related: ["field-tickets", "field-inca", "field-inventory", "field-charges", "field-signal", "field-tracking"],
    updated: "10 December 2026",
    blocks: [
      { type: "p", text: "Three jobs on a ticket cause most of the questions. Read each one before you do it: How INCA works, Inventory on a ticket, and Charges and payment. Inventory is the material you fitted. Charges is the customer's bill. They are not the same screen." },
      { type: "steps", items: [
        "Open My tickets and the job assigned to you. Switch Medianet or Ooredoo first if you work both.",
        "Add notes and photos on that ticket. On Ooredoo they are sent on. If sending fails, the text stays so you can try again.",
        "Open INCA only for the recommended action, and only with an ONT that was issued to you. Record that serial in Inventory after it succeeds.",
        "Open Charges only for the priced invoice. Wait for the bank. Do not type a receipt.",
        "Clear No response before closing. Wait for Last Mile when Transport still has the cabling.",
        "Turn on location sharing when dispatch should see you. Account is where you change the temporary password.",
      ] },
      { type: "p", text: "You cannot issue stock to yourself, open another technician's tickets to edit them, or change roles." },
    ],
  }),
  article({
    slug: "role-admin",
    title: "Administrator guide",
    summary: "Full access: users, roles, and what the other screens still mean.",
    category: "roles",
    audience: { admin: true },
    related: ["users", "roles-screen", "roles"],
    blocks: [
      { type: "p", text: "Full access opens every screen, including Roles & permissions. Create the person under Users and choose a role. Change what that role can see under Roles & permissions. Built-in full-access roles cannot be reduced." },
      { type: "list", items: [
        "Stock holder is the supervisor. Store without stock holder is the store team. Field technician is the phone app, and that role also needs the Technician app screen.",
        "Dashboards, the operations board, reports, and finance are their own screens. Full access does not turn a dashboard into the field ticket.",
        "Do not deactivate a user to clear their stock. Move the stock first.",
        "A blank map picture is the tile service, not a role setting. The technician list still loads.",
      ] },
    ],
  }),
  article({
    slug: "role-office",
    title: "Dashboards, reports, and finance",
    summary: "For roles that watch work, export it, or read payments.",
    category: "roles",
    audience: { screens: ["dashboard", "operations_board", "live_map", "master_report", "ticket_aging", "finance_overview", "payments"] },
    related: ["medianet-dashboard", "ooredoo-dashboard", "master-report", "finance"],
    blocks: [
      { type: "p", text: "Many roles are only some of these screens. The role name is whatever an administrator typed. What you can do is the screens on it." },
      { type: "list", items: [
        "Live map, the two dashboards, and the operations board are for watching. They do not assign a ticket and they do not edit the field job.",
        "Auto-assign is the screen that offers tickets, and only if your role includes it at edit.",
        "Master report and Ticket aging export or display ticket history. They do not close tickets.",
        "Finance overview and Paid payments show what the bank has confirmed. They do not take a customer payment.",
      ] },
    ],
  }),

  article({
    slug: "faq",
    title: "Common questions",
    summary: "Sign-in, missing buttons, and what a screen is not allowed to do.",
    category: "faq",
    related: ["roles", "navigation", "settings"],
    blocks: [
      { type: "h", text: "A button I was told about is not on my screen." },
      { type: "p", text: "Your role does not include it, or it is view-only so the change control is hidden. An administrator adds the screen or the capability. Sharing a login is not the workaround." },
      { type: "h", text: "I changed Settings and I still cannot open a page." },
      { type: "p", text: "Settings changes appearance and your start page. It does not change permissions." },
      { type: "h", text: "The dashboard will not let me edit the ticket." },
      { type: "p", text: "That is how the dashboards work. The assigned technician edits the ticket in the field app." },
      { type: "h", text: "I forgot my password." },
      { type: "p", text: "The sign-in page tells you to ask an administrator. They set a new temporary password on your user. You change it from the field Account page, or the next time you are asked." },
    ],
  }),
  article({
    slug: "faq-field",
    title: "Field troubleshooting",
    summary: "Notes, closing, signal, and provisioning waits.",
    category: "faq",
    audience: { field: true },
    related: ["field-ticket", "field-inca", "field-inventory", "field-charges", "field-signal"],
    updated: "10 December 2026",
    blocks: [
      { type: "h", text: "The field app says something went wrong on an Ooredoo note." },
      { type: "p", text: "The note was not saved. Wait a moment and send it again. If it keeps failing, an administrator should check the Ooredoo connection. Do not assume the customer ticket already has the note." },
      { type: "h", text: "I cannot close the ticket." },
      { type: "p", text: "Read Before closing. No response must be cleared. Last Mile must finish before you continue. A payment link may still be unpaid. Inventory or INCA may still be required when those checks are enforced." },
      { type: "h", text: "Provisioning is taking a long time." },
      { type: "p", text: "mPro is waiting for INCA. If the OLT does not see the ONT, there is no optical reading and the task cannot finish. Power and fibre have to be checked on site. Retry after the ONT shows on the OLT. The office Provisioning log shows the same wait." },
      { type: "h", text: "Signal check has no level." },
      { type: "p", text: "INCA did not return a reading. That is the same situation as a provisioning wait: the OLT does not currently see the ONT." },
      { type: "h", text: "Dispatch cannot see me on the map." },
      { type: "p", text: "You are offline, sharing is off, or the phone has not sent a recent point. Open Location tracking and match the device identifier in mPro Location Tracker." },
    ],
  }),
  article({
    slug: "faq-stock",
    title: "Stock troubleshooting",
    summary: "Remove, rejected serials, and Excel rows.",
    category: "faq",
    audience: { screens: ["stock"] },
    related: ["stock-returns", "bulk-ont", "stock"],
    blocks: [
      { type: "h", text: "I took an item back. Where is Remove?" },
      { type: "p", text: "It is on your row, not the technician's. Open In hand, set Holder to yourself, and Remove the item that now shows an in-hand quantity." },
      { type: "h", text: "Why was an ONT serial rejected?" },
      { type: "p", text: "It is already with a supervisor or technician, already installed on a ticket, listed twice, not an ONT item, or the item code is not in the catalogue. The preview or the error names which one. A serial that was returned and matches the same item can be issued again." },
      { type: "h", text: "The Excel file will not confirm." },
      { type: "p", text: "Confirm stays off while any row is a problem, unless you leave those rows out. Only .xlsx is accepted. The example row in the template is ignored. Quantities are not issued from this file." },
      { type: "h", text: "The store cannot remove a technician's serial." },
      { type: "p", text: "That is refused on purpose. The supervisor takes it back, then removes it from their own row if it was wrong." },
    ],
  }),
  article({
    slug: "faq-map",
    title: "The map does not draw",
    summary: "When the map picture is missing but the technician list is there.",
    category: "faq",
    audience: { screens: ["live_map"] },
    related: ["live-map", "field-tracking"],
    blocks: [
      { type: "p", text: "The map picture is loaded from OpenFreeMap. If that service is unreachable, the map area stays empty. The technician list, search, and details still work, and phones keep sending location. Changing a role does not fix a missing picture. Refresh the page once the connection is back." },
      { type: "p", text: "If the map loads but a person is missing, they are not sharing a recent location. That is Location tracking on their phone." },
    ],
  }),
];

export function articleText(article: HelpArticle): string {
  return [article.title, article.summary, ...article.blocks.flatMap((block) => (block.type === "p" || block.type === "h" || block.type === "note" ? [block.text] : block.items))]
    .join(" ")
    .toLowerCase();
}
