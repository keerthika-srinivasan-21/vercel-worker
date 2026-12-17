// The issue catalog. Edit here, commit, redeploy. Policy is enforced in code (lib/policy.ts), not in prompts.
export const catalogData = [
  { id: 'webhook-disabled-by-system', title: 'Webhook switched off by the system after repeated failures', detect: 'get_webhook_health', repair: 'reenable_webhook', verify: 'get_webhook_health', risk: 'low', auto_repair: true, max_per_day: 2, status: 'active' },
  { id: 'page-not-republished', title: 'Page not republished after shared content changed', detect: 'check_page_freshness', repair: 'republish_pages', verify: 'check_page_freshness', risk: 'low', auto_repair: true, max_per_day: 5, max_scope: 10, status: 'active' },
  { id: 'item-name-clash', title: 'Two sibling items differ only by a space or dash', detect: 'manual', risk: 'medium', auto_repair: false, escalate: 'author', status: 'active' },
  { id: 'credentials-rejected', title: 'Receiver rejects the webhook credentials', detect: 'get_webhook_health', risk: 'high', auto_repair: false, escalate: 'person', status: 'active' },
];
