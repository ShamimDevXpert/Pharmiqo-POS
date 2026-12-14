/**
 * English UI strings. Every shell string goes through a key so a Bangla dictionary (bn.ts)
 * can be added without touching components. Keys are dot-namespaced by area.
 */
export const en = {
  "app.name": "Pharmiqo POS",
  "app.attribution": "Powered by Quantovest",
  "nav.label": "Main navigation",
  "nav.home": "Home",
  "shell.menu.open": "Open menu",
  "shell.menu.close": "Close menu",
  "shell.sidebar.collapse": "Collapse sidebar",
  "shell.sidebar.expand": "Expand sidebar",
  "shell.branch": "Branch",
  "shell.branch.none": "No branch assigned",
  "shell.branch.switchFailed": "Could not switch branch. Try again.",
  "shell.businessDate": "Business date",
  "shell.userMenu": "Account menu",
  "shell.signOut": "Sign out",
  "shell.offline": "You are offline. Changes cannot be saved until the connection returns.",
  "dashboard.title": "Dashboard",
  "dashboard.welcome": "Welcome, {name}",
  "dashboard.organization": "Pharmacy",
  "dashboard.branch": "Working branch",
  "dashboard.role": "Your role",
  "dashboard.noBranch":
    "You are not assigned to any branch yet. Ask the owner to grant one before you can sell or receive stock.",
  "forbidden.title": "You don't have access to this page",
  "forbidden.body": "Ask the owner or a manager if you need it.",
  "error.title": "Something went wrong",
  "error.body": "The page could not be loaded. Your data was not changed.",
  "error.retry": "Try again",
  "notFound.title": "Page not found",
  "notFound.back": "Go to dashboard",
} as const;

export type MessageKey = keyof typeof en;
