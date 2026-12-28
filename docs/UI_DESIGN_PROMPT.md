# ZOLA STYLISH — UI/UX design prompt (checked against the real system)

This is the Figma prompt, corrected so the designs match what the ZOLA STYLISH
MANAGEMENT SYSTEM actually does. Part 1 lists what was changed and why. Part 2 is
the prompt to paste into Figma.

---

## Part 1 — What was changed and why

| Original prompt said | The real system | Change made |
|---|---|---|
| Kufumua has "cost brackets" from TZS 2,000 to 20,000 | They are **price bands** (2,000–5,000 · 6,000–10,000 · 11,000–20,000), and Kufumua has **no product cost** | Rewritten as price bands with the exact split for each band |
| Deduct "hair-type costs", "quantity costs" and "jelly costs" as three separate steps | One step: **products used** (each product × quantity × its cost, e.g. hair extensions × 2 packs, jelly × 1) | One itemised "Products used" deduction |
| "70% divided per the 50/50 sharing arrangement" | After the 30% for operations, the remaining 70% is split **50% staff / 50% salon profit**. The staff half is shared **equally** between everyone who performed the service. The percentages can be changed in Settings | Made explicit, with worked examples |
| One formula for every service | Each service has its own rule: **General formula**, **Price bands** (fixed amounts or the general formula per band) or **Not configured** (cannot be sold) | Added rule types and examples (Kufumua, Steaming, Relaxer, Kubana Nyuele) |
| Fixed menus per role | Menus come from **permissions**. Roles can be edited, and custom roles can be created | The listed menus are the defaults; only permitted modules are shown |
| "Role switching" in the app | Each person signs in with their own account and the server enforces permissions. A role switcher would be a security hole | A role switcher is allowed only as a Figma prototype shortcut |
| Employee salary information | The salon pays **commission only** (no salary) | Salary removed; commission and payouts kept |
| Expense "status" and "responsible employee" | Expenses have no approval status. They record **who entered them**, the vendor, a reference and a private receipt file | Fields corrected |
| Service "base price" only | A service has a fixed price, a **price range** (min–max), or a set list of allowed prices | All three price types added |
| POS "change quantity" for everything | Quantity applies to **products**. A repeated service is added as a new line | Corrected |
| "Discounts where authorised" | Anyone allowed to use the POS can give a discount (amount or %) on the whole sale | Corrected |
| Tax on receipts | Tax is **off** (no VAT on sales). The tax row appears only if it is turned on in Settings | Corrected |
| Mock data and a new frontend | The application already exists (React, Vite, Tailwind, Express, MySQL) with real APIs | The Figma output is a design and clickable prototype for the **existing** app, using its component and token names |
| Missing from the prompt | Branches, dark mode, loyalty points, QR check-in, attendance and leave, products used per service, previous-date sales, refunds and voids, commission payouts, imports, backups, two-step sign-in, first-login password change | Added where each belongs |
| Colours | The live app currently uses **rose pink and navy** | Kept your forest green and gold. Colours are tokens, so either palette works, but it is a rebrand of the current look |

---

## Part 2 — The prompt (copy everything below this line)

---

# PROJECT: ZOLA STYLISH MANAGEMENT SYSTEM
## High-fidelity UI/UX design and clickable prototype for an existing salon ERP/POS

### 1. Your role
Act as a Senior Product Designer, UI/UX Architect and Design Systems Specialist with experience in premium SaaS, salon management, POS and business software.

Design a complete, high-fidelity, clickable prototype for **ZOLA STYLISH MANAGEMENT SYSTEM**, a real salon management application already in use in Tanzania.

This is a **redesign of an existing, working application**. Every screen, field, status and rule below exists in the real system. Do not invent features, fields or business rules beyond what is described here. Where something is not described, leave it out.

Do not create a generic admin template. The result must feel like a premium commercial salon product: elegant, practical and fast to use at a busy front desk.

### 2. Product summary
The system runs the salon's daily operations:
- Customers (with loyalty points and visit history)
- Appointments, walk-ins and QR check-in
- Service catalogue, prices and per-service financial rules
- Employees, schedules, attendance and leave
- Point of sale (services and retail products), payments, refunds and voids
- Service money split: products used → operations → staff commission → salon profit
- Commission records and commission payouts (staff are paid commission only, no salary)
- Expenses (with private receipt files)
- Inventory, suppliers and purchases (stock can never go below zero)
- Reports, insights and exports
- Users, roles and permissions, branches, settings, backups and security

**Currency:** Tanzanian shillings, no decimals, written `TZS 25,000`.
**Time zone:** Africa/Dar_es_Salaam. 24-hour time by default (12-hour is a setting).
**Dates:** for example `12 Dec 2026`.
**Language:** English. Service names may be Swahili (Kufumua, Kubana Nyuele).

### 3. Users, roles and permissions
There are four default roles. **Menus and actions are driven by permissions, not hard-coded per role.** An administrator can change any role's permissions or create custom roles, so every screen must show only what the signed-in person is permitted to see.

- **Super Admin:** everything, in every branch.
- **Receptionist:** front desk work: customers, appointments, walk-ins, check-in, POS and sales history. Read-only access to services, employees/attendance and inventory. **Cannot see** product costs, commission splits, salon profit, expenses or reports.
- **Stylist / Barber:** only their own appointments. Can start and complete their services, scan QR check-in, record the products used on a service, clock in and out, and request leave. Sees only their own earnings. **Cannot see** other people's earnings, customer lists, sales totals or salon finances.
- **Accountant:** sales, payments, refunds, previous-date sales and imports of past sales, expenses, commission payouts and financial reports. Read-only access to customers, services, employees, inventory, suppliers and purchases.

Rules the UI must respect:
- Nobody can give a role or user more rights than they hold themselves. Only a Super Admin can manage Super Admin accounts.
- The commission/money breakdown is shown only to people with financial permissions (Super Admin and Accountant by default).
- Hiding something in the UI is never the protection; the server enforces every permission. Design an **Access denied** page for direct links.

### 4. Brand identity and visual direction
- Business name: **ZOLA STYLISH**
- Application name: **ZOLA STYLISH MANAGEMENT SYSTEM**
- The salon can upload its own logo (Settings → Business). Design a default "Z" monogram for when no logo is uploaded.

The look should communicate elegance, professionalism, luxury, simplicity, trust and efficiency.

**Colour palette** (as design tokens; see section 24):
- Deep forest green: primary brand colour (buttons, active navigation, key highlights)
- White: content surfaces
- Soft neutral grey: application background
- Dark charcoal: main text
- Muted gold: premium accent, used sparingly (active indicators, small highlights, the logo)
- Light green: positive states
- Soft red: errors and important warnings
- Amber: pending and warning states
- Blue: information and "confirmed"

**Dark mode is required.** Users choose Light, Dark or System; the default is a setting. Give every screen a dark variant using the same tokens (deep green-charcoal surfaces, gold accent kept subtle).

**Typography:** Inter for everything, with a consistent hierarchy: page title 24px semibold, section title 16px semibold, body 14px, captions 12px. Use tabular numbers for money.

**Avoid:** heavy gradients, glassmorphism, oversized rounded cards, excessive animation, emojis, cartoon illustrations, giant headings, excessive whitespace, generic dashboard templates, inconsistent buttons. Use subtle shadows, clean 1px borders, balanced spacing and Lucide icons.

### 5. Application shell
**Desktop**
- **Left sidebar (collapsible to icons):** logo and name, the current branch name, grouped navigation (section 6), a gold active indicator, and an unread badge on Notifications.
- **Top bar:**
  - page title or breadcrumbs
  - global search (Ctrl+K: customers, appointments, sales, products)
  - branch switcher (only for people allowed to switch branches)
  - theme switch (Light / Dark / System)
  - notifications bell with dropdown
  - user menu (name, role, My profile, Change password, Two-step sign-in, Sign out)
- **Main content:** page title, one-line description, primary actions, key figures, then tables, forms and detail panels. Use space efficiently: this is an internal tool used all day.

**Mobile (390px)**
- Bottom tab bar with the four most-used modules plus "More", which opens the full navigation drawer.
- Tables become stacked cards.
- The POS uses a full-width catalogue with a floating "Cart · 3 items · TZS 45,000" button that opens the cart.

Desktop (1440px) is the priority.

### 6. Navigation (default role menus)
Show a module only if the user has permission. These are the defaults.

**Super Admin**
- Overview: Dashboard, Notifications
- Front desk: Customers, Appointments, Walk-ins, POS / New sale, Sales history
- Finance: Payments, Commissions, Expenses, Reports
- Catalogue & stock: Services, Inventory, Suppliers & purchases
- Team: Employees (with Attendance and Leave tabs)
- Administration: User management, Roles & permissions, Settings

**Receptionist**
- Dashboard, Customers, Appointments, Walk-ins, POS / New sale, Sales history, Notifications
- Also visible by default (read-only): Services, Employees, Inventory

**Stylist / Barber**
- Dashboard, My appointments, My services, My earnings, My schedule, Notifications

**Accountant**
- Dashboard, Sales & transactions, Payments, Expenses, Commissions, Reports
- Also visible by default (read-only): Customers, Services, Employees, Inventory, Suppliers & purchases

### 7. Role dashboards
**A. Super Admin** (whole salon, current branch)
- Today's sales, with a comparison to the same day last week
- This month's revenue, with a comparison to the same days last month
- Profit this month, after staff commission
- Owed by customers: outstanding balances and how many sales
- Total customers and new this month
- Today's appointments: booked, in the chair, completed, no-show/cancelled
- Expenses this month
- Charts: 30-day revenue trend, top services, top stylists, payment method mix
- **"Service money this month" panel:** service sales → products used → operations → staff earnings → salon profit, with a share bar, the most profitable services and the most-used products
- Team today: who is clocked in, late or not in
- Stock alerts: low and out of stock
- Recent sales
- Business insights (top 3 findings)
- Recent activity (from the activity log)
- Birthdays this week

**B. Receptionist** (built for speed)
- Quick actions, always visible: **Register walk-in**, Book appointment, New customer, New sale, Check in (scan QR)
- Today's schedule as a timeline by stylist, with status colours
- Counters: waiting / pending, confirmed, in the chair, completed, no-show
- Available stylists now (free and clocked in)
- Today's sales total and recent sales (no costs or profit)
- Recent bookings
- **Quick walk-in panel without leaving the dashboard:**
  1. Find the customer by phone, or quick-register (name and phone required)
  2. Choose services
  3. Choose an available stylist
  4. "Start now"

**C. Stylist / Barber** (simple and personal)
- My day: clock in / clock out, late indicator, on-leave state
- My appointments today, in order: time, customer first name, services, notes, status
- Actions on my appointments: Start service → Record products used → Complete
- Up next
- This month: services done, service revenue, my commission, unpaid commission
- My recent services
- Shows only this stylist's own data

**D. Accountant** (financial workspace)
- Revenue today and this month
- Payments received, by method: cash, mobile money, card, bank transfer
- Outstanding customer balances
- Expenses this month
- Commission earned (unpaid) and commission payouts pending
- Operations amount and salon profit
- Charts: revenue trend, expenses by category, payment method mix
- Recent transactions: sales, refunds, voids and expenses
- Daily and monthly collection summaries
- Low-margin services waiting for review

### 8. Customers
**List**
- Columns: Customer code (`CUS-000123`), name, phone (`+255 7xx xxx xxx`), email, gender (female / male / other / unspecified), last visit, total visits, total spent, loyalty points, registered date, actions.
- Tools: search (name, phone or code), filters, sorting, pagination.
- Actions: Add customer, Import from Excel/CSV (with permission).

**Registration form**
- Required: full name and phone (must be unique).
- Optional: email, gender, date of birth, address, preferred channel (SMS / WhatsApp / email / none), marketing opt-in, notes, photo.

**Profile**
- Details and contact information
- Loyalty points and tier
- Visit history and appointments
- Purchases (sales) and payments
- Outstanding balance
- Internal notes as a timeline
- Prominent actions: **Book appointment** and **New sale**. Also Send message (with permission).

### 9. Appointments
**Views:** Day (columns per stylist), Week, Month, Agenda list. Blocks use each stylist's calendar colour. Drag to reschedule.

**Booking form**
- Customer (search or quick-add)
- One or more services; duration and price come from the services, and the price can be changed for this booking
- One or more stylists (a service can be done together)
- Date and time, offered in available slots
- Source: walk-in, phone, WhatsApp, online, other
- Notes

**Rules to show**
- The system refuses to double-book a stylist or the customer, or to book outside working hours. Show the conflict clearly, for example: "Neema is already booked 10:00–11:30 (APT-000231)". Then offer other times or stylists.

**Statuses:** Pending (amber), Confirmed (blue), In progress (green brand), Completed (light green), Cancelled (grey, with reason), No-show (red).

**Appointment drawer**
- Code (`APT-000231`), customer, services, staff, times, source and notes
- QR check-in code
- Products used
- Status actions
- **Checkout**, which opens the POS with the appointment loaded
- A receptionist quick-booking flow should take under 30 seconds.

### 10. Walk-ins
A walk-in is an appointment with source "walk-in" that starts now with an available stylist. A quick cash sale with no customer is also possible at the POS.

The Walk-ins page shows:
- Today's walk-in queue: waiting, in the chair, done
- A "Register walk-in" form: customer lookup or quick-register, services, available stylist, start now
- A shortcut to check out finished walk-ins at the POS

### 11. Services
**List or category view**
- Columns: name, category, description, price, duration, status (active / inactive), financial rule, staff who perform it.
- Categories: Haircut, Hair Styling, Braiding, Makeup, Nails, Spa, Massage, Facial, Treatment, Other. Categories are editable.

**Price types**
- Fixed price: the usual price, which can be changed for one booking or sale
- Price range, where the cashier enters the price within the range (for example Kufumua TZS 2,000–20,000)
- A set list of allowed prices (for example Steaming: 10,000 / 15,000 / 20,000 / 25,000)

**Usual products used:** the default products and quantities for the service, for example hair jelly × 1. Used to pre-fill the POS.

**Financial rule** (needs its own permission)
- **General formula:** the salon-wide percentages
- **Price bands:** for each band, either fixed amounts (operations / staff / salon profit) or the general formula
- **Not configured:** the service cannot be sold until a rule is set (for example Kubana Nyuele)

Rules are versioned: a sale keeps the rule version it was sold under. The rule editor must show a plain-language summary and a live preview for a sample price.

### 12. Point of sale (most important screen)
Optimised for fast, accurate checkout.

**Left: catalogue**
- Tabs: Services / Products
- Category filter and search (barcode or SKU scan supported)
- Service cards: name, price or price range, duration
- Product cards: name, price, stock left; out-of-stock products are disabled

**Right: current sale**
- **Customer:** search or quick-add. With no customer it is a walk-in sale: paid in full, no loyalty points.
- **Service lines:**
  - price, which the cashier can change for this sale (inside the range, or picked from the list, when the service has one)
  - who performed it: one or more staff
  - "Products used": an expandable editor listing the inventory products and quantities, for example *Hair extensions 1B × 2 packs* and *Hair jelly × 1*, pre-filled from the service's usual products
- **Product lines:** quantity stepper, limited to stock.
- **Discount** on the whole sale: none / amount / %.
- **Loyalty points:** redemption when the customer has enough.
- **Totals:** subtotal, discount, loyalty discount, **total**. Show a tax row only if tax is turned on in Settings; it is off by default.
- **Actions:** Charge, Clear, Add note, **Record previous sale** (with permission: needs the date and a reason, and is marked "recorded later" everywhere).
- **Appointment checkout:** loads the appointment's services, staff and recorded products.

**Payment modal**
- Up to 4 payments split across Cash, Mobile money, Card and Bank transfer, each with an optional reference
- For cash: amount tendered and change due
- Partial payment (leaving a balance) only for a registered customer, and only when allowed in Settings
- Payment status: Paid / Partial / Unpaid

**After the sale**
- Success state with invoice `INV-000123` and receipt `RCT-000123`
- Print receipt (thermal or A4), New sale, View sale

#### The money split (must be visible, never a bare total)
For each service line, people with financial permission see an expandable **"Money breakdown"**. The steps are worked out by the server and shown in this order:

1. **Customer price** of the service
2. **− Products used**, itemised, for example hair extensions TZS 8,000 + jelly TZS 2,000. All product costs (hair type, quantity, jelly, gel and so on) are one itemised deduction.
3. **= Amount after products**
4. **− Operations: 30%** of the amount after products
5. **= Remaining 70%**
6. **Staff: 50% of the remaining**, shared **equally** between everyone who performed the service. Show each name and amount.
7. **Salon profit: 50% of the remaining**

The percentages (30 / 50 / 50) are the salon's general formula. They can be changed in Settings → Financial, so always show the percentage used.

**Worked example (general formula, two stylists)**
- Price TZS 50,000
- Products used − TZS 10,000
- After products: TZS 40,000
- Operations (30%): − TZS 12,000
- Remaining: TZS 28,000
- Staff (50%): TZS 14,000, shared Neema TZS 7,000 · Asha TZS 7,000
- Salon profit (50%): TZS 14,000

**Kufumua (price bands, no product cost deducted)**

| Band | Example price | Operations | Staff | Salon profit |
|---|---|---|---|---|
| 2,000–5,000 | 4,000 | fixed 1,000 | 3,000 (the rest) | 0 |
| 6,000–10,000 | 8,000 | fixed 2,000 | 6,000 (the rest) | 0 |
| 11,000–20,000 | 15,000 | 30% = 4,500 | 5,250 | 5,250 |

The last band uses the general formula. A price outside every band (for example 5,500) is refused with the message: "No rule for this price".

**Fixed-amount services** (no percentages shown)
- Steaming at 15,000: operations 6,000 · staff 3,000 · salon profit 6,000
- Relaxer at 10,000: operations 4,000 · staff 3,000 · salon profit 3,000

**Warnings**
- When products cost as much as or more than the price, show a red "Negative margin" or amber "Zero margin" badge. The sale is flagged for review.

**Who sees what**
- The customer-facing total and the internal split must look clearly different: the split goes in a subdued "internal" panel, never on the receipt.
- A receptionist sees no costs or split.

### 13. Sales history and sale detail
**List**
- Columns: invoice, receipt, date (with a "recorded later" tag when backdated), customer or "Walk-in customer", total, paid, balance, payment status, sale status (Completed / Refunded / Voided), cashier.
- Filters: date range, status, payment status, payment method, customer.

**Detail**
- Items with staff, payments, balance, and **Add payment** for balances
- Money breakdown per service, with permission
- Actions by permission:
  - **Refund** (reason; stock returned; commission reversed)
  - **Void** (reason; for mistakes)
  - **Change date** (reason)
  - **Correct service** (products used, price or staff; keeps a revision history)
  - Print receipt or invoice

### 14. Payments
- Columns: date, invoice, customer, method, type (Payment / Refund / Void), amount, reference, received by.
- Filters: date range, method, type.
- Daily and monthly collection totals by method.

### 15. Employees
**List**
- Columns: employee code (`EMP-0007`), photo, name, job title, role of the linked user account, phone, status (Active / On leave / Inactive / Terminated), bookable, services they perform, this month's services and commission, actions.

**Profile**
- Personal and employment details
- Calendar colour
- Linked user account
- Weekly work schedule (hours per day)
- Services they perform
- Service history
- Performance (services, revenue, commission)
- Attendance: Present / Late / Absent / Half day / On leave, with clock-in and clock-out times
- Leave: annual, sick, maternity, paternity, unpaid, other; Pending / Approved / Rejected / Cancelled

**Pay:** staff are paid **commission only**. Do not design salary fields. Commission figures are visible only to people with payroll permission and to the employee themselves.

### 16. Commissions
**Commission records**
- Columns: date, employee, service, invoice, service price, products used, amount after products, operations, staff share (this person's part), salon profit, status (Earned / Paid / Reversed). "Reversed" happens when a sale is refunded or voided.
- Filters: period (day / week / month / custom), employee, status.
- Summary: unpaid, paid, reversed.

**Payouts**
- "Prepare payouts" for a period creates one payout per employee: commission total + bonus − deductions = net pay. Status: Pending / Paid.
- "Mark paid" asks for the method and date, then **records the payout as an expense automatically**.

**Other**
- **Employee commission statement:** printable, for one employee and period.
- **Low-margin review:** services with zero or negative margin, where an authorised person marks them reviewed or corrects them.

### 17. Expenses
- Columns: date, category (Rent, Electricity, Water, Staff commissions, Supplies, Marketing, Maintenance, Transport, Other; editable), description, amount, payment method, vendor / paid to, reference, receipt file (image or PDF; private, opened only by people allowed to see expenses), recorded by.
- Actions: Add expense, Edit / Delete (with permission), Manage categories, search, filters (date range, category, method), expense report.
- **There is no approval status.**

### 18. Inventory, suppliers and purchases
**Products**
- Columns: name, SKU, barcode, category (Hair Care, Hair Extensions, Skin Care, Nail Care, Makeup and so on), supplier, unit, cost price, selling price, stock, minimum stock, status (Active / Inactive / Discontinued), use (Sold at POS / Salon use only), expiry date, last updated.
- Stock status badges: In stock / Low / Out of stock.

**Stock adjustment**
- Fields: reason type (stock in, stock out, damage, internal use, adjustment) and a note. Stock can never go below zero; show the validation.

**Movement history**
- Types: opening, purchase, sale, refund, adjustment, stock in, stock out, damage, internal use, service use, void.

**Suppliers and purchases**
- Supplier list
- Purchase orders (`PO-000045`): Ordered → Received (adds stock) or Cancelled
- Supplier payments: Unpaid / Partial / Paid

**Low-stock alerts** on the dashboard and in notifications.

### 19. Reports and analytics
Report tabs:
- **Sales:** daily, weekly, monthly, by service, by employee, by payment method, walk-in share
- **Financial:** revenue, expenses, operations, staff commission, salon profit, net profit
- **Service costing:** price → products → operations → staff → salon profit, per service
- **Customers:** new, returning, visit frequency, spending
- **Employees:** performance, services completed, commission earned, service distribution
- **Inventory:** stock value, movements
- **Insights:** plain-language findings

Controls: period presets (today, this week, this month, last month, custom range) and filters. Every chart also has a table view. Actions: Export PDF, Export Excel, Export CSV (with permission), Print. Exports and prints carry ZOLA STYLISH branding.

### 20. Receipts and invoices
**Thermal receipt (80mm) and A4 invoice**, both containing:
- Logo and ZOLA STYLISH name; salon phone, email, address and TIN/VAT number when set
- Invoice number and receipt number; date and time ("recorded later" when backdated); cashier
- Customer name, or "Walk-in customer"
- Lines: service or product, staff, quantity, unit price, line total
- Discount, loyalty discount, **Total**
- Payments by method, amount paid, change, **balance due**
- Loyalty points earned and balance
- Footer message (editable in Settings), for example: *"Thank you for choosing Zola Stylish. We look forward to seeing you again!"*

**Never show** costs, commission or profit on a receipt.

### 21. Notifications and activity
**Notification centre** (bell dropdown + full page): unread badges, timestamps, mark as read. Types that exist:
- a stylist is assigned to a new or changed booking
- a customer confirms or cancels by WhatsApp reply
- a new customer is registered
- low stock
- a payment is received on a balance
- a sale is recorded for a previous date
- a sale is refunded or voided

Customer messages (WhatsApp/SMS) appear in a separate Messages tab for people allowed to send them.

**Activity log** (Settings): who, what, when, device, and old → new values for changes. Filters: user, action, date.

### 22. Settings and administration
- **Business:** salon name, logo, phone, email, address, website, TIN and VAT number.
- **Financial:**
  - currency (TZS, 0 decimals)
  - invoice and receipt prefixes, receipt footer, receipt format (thermal / A4), allow partial payments
  - **general formula: operations 30%, staff 50%, salon profit 50%**, with a live example
- **Users:**
  - create and edit (name, email, role, branch)
  - activate / deactivate, reset password, unlock, reset two-step sign-in
  - shows whether each user has two-step sign-in on
- **Roles & permissions:** a permission matrix grouped by module (customers, appointments, services, employees, POS & sales, inventory, suppliers, expenses, reports, settings). Create custom roles. The Super Admin role is locked.
- **Branches:** add and edit branches.
- **Loyalty:** points rules and tiers.
- **Notifications & WhatsApp:** message templates and integration.
- **Imports:** Excel/CSV for customers and past sales, with a preview before saving.
- **Backups:** list, create, download; encrypted; schedule.
- **Security:**
  - two-step sign-in policy (nobody / administrators / everyone)
  - a security checklist with OK / Warning items
- **System:** time zone, 12h/24h time, default theme (light / dark / system), booking slot interval, working hours, buffer between appointments.

### 23. Sign-in and account screens
- **Sign in:** email + password, then a 6-digit code from an authenticator app when two-step sign-in is on (or "use a recovery code").
- **Forgot password** and **Reset password**.
- **First sign-in:** a forced "Change your password" screen.
- **Set up two-step sign-in:** password → scan QR / type key → enter code → show recovery codes once, with Copy and Save.
- **My profile:** details, password, two-step sign-in.
- **Session expired** message, **Access denied** page, **Page not found**.

### 24. Design system and components
Name tokens and components exactly as below so the design maps directly onto the existing code.

**Colour tokens** (light and dark values for each):
- `canvas` (app background)
- `surface`, `surface-2`, `surface-3`
- `line` (borders)
- `fg` (text), `muted` (secondary text)
- `accent` (brand text and links)
- `success`, `warning`, `danger`, `info`
- A `brand-50 … brand-900` forest green scale and a `gold-50 … gold-900` scale

**Other tokens**
- Spacing on a 4px grid
- Radius: 8px for inputs, 12px for buttons and cards, full for badges
- Two subtle shadow levels

**Components, with variants and states** (default, hover, focus, disabled, loading, error):
- Button: primary, secondary, outline, ghost, danger, danger-ghost; sizes xs / sm / md / lg
- IconButton (with badge)
- Input, PasswordInput, Select, Textarea, Checkbox, Switch
- Card, CardHeader, StatCard (label, value, trend %, caption)
- Badge (tones: neutral, brand, success, warning, danger, info) and StatusBadge (every status listed in this prompt)
- Avatar (photo or initials)
- PageHeader, SearchInput, Tabs, Segmented control
- DataTable (sortable columns, row actions, empty, loading and error states, mobile card layout) and Pagination
- DateRange, FilterSelect, Dropdown
- Modal, Drawer, ConfirmDialog
- EmptyState, ErrorState, Skeleton loaders
- Toast notifications (success, error, info)
- Charts (line/column, ranked bars, share bar, donut), each with a table view
- Logo / BrandMark
- Sidebar (expanded and collapsed), Header, NotificationDropdown, MobileNav (bottom bar + drawer)
- Feature components: CustomerPicker, AppointmentForm, StaffPicker, ProductsUsedEditor, MoneyBreakdown, CartPanel, PaymentModal, ReceiptPreview (thermal and A4)

### 25. Prototype requirements
Build a clickable prototype that shows the real flows:

1. **Receptionist:** register a walk-in from the dashboard → it appears in the schedule → stylist starts and completes it → receptionist checks out at the POS → split payment (cash + mobile money) → receipt.
2. **Receptionist:** book an appointment → double-booking conflict message → pick a suggested time → confirmed.
3. **Stylist:** clock in → open the appointment → record products used → complete → see the commission in My earnings.
4. **Accountant:** see the sale in Sales & transactions and Payments → open the money breakdown → prepare monthly payouts → mark one paid → it appears in Expenses.
5. **Super Admin:**
   - edit Kufumua's price bands and see the preview
   - deactivate a user
   - change a role's permissions
6. **Inventory:** adjust stock (with a negative-stock validation error) → low-stock alert.
7. **Expenses:** add an expense with a receipt file.

Also show: form validation, loading, empty and error states, success toasts and confirmation dialogs.

For demonstration only, the prototype may include a "View as: Super Admin / Receptionist / Stylist / Accountant" switch. **In the real product this does not exist:** each person signs in with their own account.

**Sample data**
- Names: realistic Tanzanian names (Neema, Asha, Rehema, Baraka, Juma, Zawadi)
- Phones: `+255` numbers
- Money: TZS amounts with no decimals
- Services from the salon's catalogue:
  - Kufumua (TZS 2,000–20,000), Steaming, Relaxer
  - Knotless Braids (90,000), Braiding (60,000), Silk Press (35,000), Wash & Blow-dry (20,000), Kids Haircut (8,000)
  - Hair Treatment (30,000), Manicure (15,000), Pedicure (20,000), Gel Polish (25,000)
  - Facial (40,000), Makeup (50,000), Bridal Makeup (150,000)
  - Kubana Nyuele, shown as "Not configured"

Keep records consistent across roles: the same customer, sale and commission appear in every view that is allowed to see them.

### 26. Deliverables
- Frames for every screen at **1440px desktop** and **390px mobile**, in **light and dark**
- A component library with variants, and colour tokens as Figma variables using the names in section 24
- The clickable prototype flows in section 25
- Notes on interactions and edge cases (conflicts, refused prices, negative margin, stock limits, permission-hidden areas)

Every screen must answer three questions:
1. What does this person need to know?
2. What do they need to do?
3. What must they **not** be able to see or do?

### 27. Out of scope (do not design)
- Online booking by customers
- E-commerce
- Salary payroll
- Tax/VAT filing
- Multi-currency
- Any feature not described above
