/** Step-by-step help for each kind of person. Menu and button names match the screens. */
export interface Task { title: string; steps: string[]; href?: string }
export interface Guide { name: string; intro: string; parts: Array<{ title: string; tasks: Task[] }> }

export const GUIDES: Record<'partner' | 'customer' | 'desk' | 'visitor', Guide> = {
  partner: {
    name: 'Guide for sales partners',
    intro: 'Introduce businesses to products, follow each deal and get your share. This covers people selling on their own and organizations with a team.',
    parts: [
      { title: 'Get ready to sell', tasks: [
        { title: 'Choose a product', href: '/partner/products', steps: ['Open Products. Filter by type, industry, country or your share.', 'Open a product to see the price, your share, who it suits and answers to common objections.', 'If the product needs approval, ask to sell it from its page.'] },
        { title: 'Qualify to sell it', href: '/partner/training', steps: ['Open Promote, then Training. My path to selling shows what is still missing.', 'Read the lessons, choose I have read this, then take the test.', 'Sign the short commitment with Read and sign.', 'Your certificate lasts 12 months. You are told before it ends.'] },
        { title: 'Set up how you are paid', href: '/partner/account', steps: ['Open Account. Add the bank or mobile account under Where we send your money.', 'We check the account before the first payment, so do this early.', 'Add any documents we ask for.'] },
      ] },
      { title: 'Find and register customers', tasks: [
        { title: 'Keep a list of prospects', href: '/partner/customers', steps: ['Open Referrals, then Customers.', 'Choose Add a customer, or Bring a list for many at once.', 'Set a status and add notes. When one is interested, choose Register as a lead.'] },
        { title: 'Register a lead', href: '/partner/products', steps: ['Open the product and fill in the Register lead form with the company and contact person.', 'Confirm the person agreed to be contacted.', 'Follow it under Referrals, then Leads. An accepted lead is protected, and the date is shown.'] },
        { title: 'Share a link, code or poster', href: '/partner/links', steps: ['Open Promote, then Links and codes, and choose Create a link.', 'Copy it, or choose Show the code to print the QR code.', 'For a ready post or flyer, open Posts and flyers and choose Use this template.'] },
      ] },
      { title: 'Win the deal and get paid', tasks: [
        { title: 'Move a deal forward', href: '/partner/deals', steps: ['Open Referrals, then Deals, and open one.', 'Record what happened, add notes and documents, or choose Request a demo or Prepare a quote.', 'The team confirms the win, the order and the payment, and you see each step.'] },
        { title: 'Talk to the customer and to us', href: '/partner/messages', steps: ['Open Messages. Write in the deal’s conversation, or choose Write to our team.', 'A message with contact details or a supplier’s name may be checked before it is delivered.'] },
        { title: 'See and withdraw your earnings', href: '/partner/earnings', steps: ['Open Earnings. Every payment is explained line by line.', 'Money is held for a time after the customer pays, in case of a refund.', 'When it is ready, ask for a withdrawal, or wait for the monthly payout. Use I disagree if a figure looks wrong.'] },
      ] },
      { title: 'Organizations and teams', tasks: [
        { title: 'Add your people', href: '/partner/team', steps: ['Open Team, then People, and choose Invite someone.', 'Pick a role: owner, admin, leader, member, finance or viewer. The role decides what they see.', 'Branches and teams let a leader follow only their own people.'] },
        { title: 'Share commission with members', href: '/partner/shares', steps: ['Open Earnings, then Member shares.', 'Choose Propose rule. A second person approves it.', 'Your own earnings from the platform do not change. This only divides them.'] },
        { title: 'Follow results', href: '/partner/insights', steps: ['Open Reports for leads, deals and earnings over any dates.', 'Set targets on Home, and add team rewards under Team, then Incentives.'] },
      ] },
      { title: 'When something is wrong', tasks: [
        { title: 'Ask for help or report a problem', href: '/partner/support', steps: ['Search the common questions on this page first.', 'Ask other partners in the community below.', 'For anything about your own money, deals or account, choose Write to our team and open a request. You can follow each reply.'] },
      ] },
    ],
  },
  customer: {
    name: 'Guide for customers',
    intro: 'See what you bought, pay, get help and ask for more, all in one place.',
    parts: [
      { title: 'Buying', tasks: [
        { title: 'Ask about a product or get a quote', href: '/my/ask', steps: ['Open Ask, choose the product and say what you need.', 'Tick if you would like a demonstration or a quote.', 'Our answer appears in your account and by email.'] },
        { title: 'Accept a quote and pay', steps: ['Open the private link we send you.', 'Read the quote and accept it, or say what should change.', 'Pay the invoice from the same link. Your receipt stays there.'] },
      ] },
      { title: 'After you buy', tasks: [
        { title: 'Follow your order', href: '/my', steps: ['Open Home and choose the order.', 'You see the setup steps, delivery and invoices.', 'Use Change or cancel to ask for more users or to end it.'] },
        { title: 'Get help with something you bought', href: '/my', steps: ['Open the order and choose Ask for help.', 'Say what is wrong. You see every reply there.', 'When it is solved, you can rate it.'] },
        { title: 'Add your colleagues', href: '/my/company', steps: ['Open Company and choose Invite a colleague.', 'They sign in with their own email and see your company’s orders.'] },
      ] },
    ],
  },
  desk: {
    name: 'Guide for the platform team',
    intro: 'The team runs the catalogue, decides on people and leads, sells direct, collects money and pays partners. Suppliers have no sign-in: their records are kept here.',
    parts: [
      { title: 'Every day', tasks: [
        { title: 'Work through Home', href: '/desk', steps: ['The counts at the top show what waits for you.', 'Overdue comes first, then To do. Add a task for anything else.'] },
        { title: 'Approve accounts and partners', href: '/desk/approvals', steps: ['Open Approvals. Check the details and documents.', 'Approve, or decline with a reason the person can read.', 'Check payout accounts here before any money is sent to them.'] },
        { title: 'Decide on leads and follow deals', href: '/desk/leads', steps: ['Open Sales, then Leads. A possible duplicate is flagged and must be settled first.', 'Accept to open a deal. In the deal, choose Confirm the win, create the order, then Record payment and Confirm delivery.'] },
        { title: 'Answer messages, requests and posts', href: '/desk/support', steps: ['Open Inbox. Messages and replies held for a check wait at the top.', 'Community lists questions from partners and customers. Publish or remove a held post there.', 'Help answers holds the common questions everyone sees. Add one when the same question keeps coming.'] },
      ] },
      { title: 'Catalogue and suppliers', tasks: [
        { title: 'Add a supplier and a product', href: '/desk/suppliers', steps: ['Open Catalogue, then Suppliers, and choose Add a supplier.', 'Under Products, add the product with its sale price, purchase price and commission. Import takes a list.', 'Add a picture, sales material and a course, then publish.'] },
        { title: 'Run campaigns and announcements', href: '/desk/campaigns', steps: ['Open Catalogue, then Campaigns, and choose Add a campaign.', 'Under Settings, Announcements tells partners what is new.'] },
      ] },
      { title: 'Money', tasks: [
        { title: 'Pay partners', href: '/desk/money', steps: ['Open Finance, then Money. Choose Create payouts for what is ready.', 'After the bank confirms, choose Confirm it was paid, or It failed.', 'Sales and profit shows what each sale earned after purchase price and commission.'] },
      ] },
      { title: 'Settings', tasks: [
        { title: 'Team, plans, taxes and rules', href: '/desk/admin', steps: ['Open Settings, then Administration, and Invite someone with a role.', 'Set tax rates, categories, plans and the emails the platform sends.', 'Records holds the rules and the history of changes.'] },
      ] },
    ],
  },
  visitor: {
    name: 'Guide for visitors',
    intro: 'Look at products, ask about one, or join as a sales partner.',
    parts: [
      { title: 'Start', tasks: [
        { title: 'Find a product and ask about it', href: '/', steps: ['Browse the products on the front page.', 'Open one and send the enquiry form, or pick a time for a demonstration.', 'We answer by email with a private link to follow it.'] },
        { title: 'Become a sales partner', href: '/sell', steps: ['Choose Sell with us, then Become a sales partner.', 'Create a personal or organization account and confirm your email.', 'After approval, take a product course and start registering leads.'] },
      ] },
    ],
  },
}
