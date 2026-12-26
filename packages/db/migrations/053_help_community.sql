-- The help centre: answers grouped by topic, and a community where people ask and answer each other.
ALTER TABLE core.help_articles ADD topic text NOT NULL DEFAULT '';

-- Partners and customers each have their own board, so neither ever reads the other's.
CREATE TABLE core.community_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board text NOT NULL CHECK (board IN ('partner', 'customer')),
  parent_id uuid REFERENCES core.community_posts,
  org_id uuid NOT NULL REFERENCES core.organizations,
  user_id uuid NOT NULL REFERENCES core.users,
  author text NOT NULL,
  from_team boolean NOT NULL DEFAULT false,
  title text NOT NULL DEFAULT '',
  body text NOT NULL,
  status text NOT NULL DEFAULT 'shown' CHECK (status IN ('shown', 'held', 'removed')),
  accepted_id uuid REFERENCES core.community_posts,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_posts_board ON core.community_posts (board, created_at DESC) WHERE parent_id IS NULL;
CREATE INDEX community_posts_answers ON core.community_posts (parent_id);
ALTER TABLE core.community_posts ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON core.community_posts TO app_system USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON core.community_posts TO app_system;

-- Answers every installation starts with. The team changes or removes them under Help answers.
INSERT INTO core.help_articles (audience, topic, title, body) VALUES
  ('partner', 'Getting started', 'How do I start selling a product?', 'Open Products and choose one. Take its course under Training, pass the test and sign the short commitment. You can then register leads for it and create links.'),
  ('partner', 'Getting started', 'Why can I not sell this product yet?', 'Pass the product course and sign the short commitment. Both are on the Training page. A certificate lasts 12 months.'),
  ('partner', 'Leads and deals', 'How do I register a lead?', 'Open the product and fill in Register lead with the company and contact. You see the decision under Referrals, Leads, usually within three working days.'),
  ('partner', 'Leads and deals', 'How long is my lead mine?', 'An accepted lead is protected for 90 days, and longer while the deal is moving. The date is shown on the deal.'),
  ('partner', 'Leads and deals', 'What if someone else registered the same customer?', 'The team checks both and decides by the rules. If you disagree, use I disagree beside the lead and say why.'),
  ('partner', 'Money', 'When is commission paid?', 'Commission is ready 30 days after the customer pays and the product is delivered. Ask for a withdrawal or wait for the monthly payout.'),
  ('partner', 'Money', 'Why did my balance go down?', 'A refund to a customer takes back the commission earned on that money. The Earnings page shows each change and why.'),
  ('partner', 'Your team', 'How do I add people to my organization?', 'Open Team, then People, and choose Invite someone. You pick their role, which decides what they can see and do.'),
  ('customer', 'Paying', 'How do I pay an invoice?', 'Open the private link in the invoice email and choose how to pay. Your receipt is kept on your page.'),
  ('customer', 'Your products', 'How do I add users to my subscription?', 'Open Home, choose the order and ask for more users. You see the price before you agree.'),
  ('customer', 'Your products', 'How do I cancel?', 'Send a cancellation request from your order. You see each step until it is done.'),
  ('customer', 'Your products', 'How do I report a problem?', 'Open the order and choose Ask for help. We answer there and you can follow it.'),
  ('both', 'Account and security', 'I forgot my password', 'Choose Forgot password on the sign-in page. We email you a link that lets you set a new one.'),
  ('both', 'Account and security', 'Who can see what I post in the community?', 'Partners see only the partner community and customers only the customer community. Your first name is shown, not your company. The team checks posts with contact details or links before others see them.');
