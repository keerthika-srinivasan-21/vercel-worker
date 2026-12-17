import { z } from 'zod';

export const IssueSchema = z.object({
  id: z.string(), title: z.string(), detect: z.string(), repair: z.string().optional(), verify: z.string().optional(),
  risk: z.enum(['low', 'medium', 'high']), auto_repair: z.boolean(),
  max_per_day: z.number().int().positive().optional(), max_scope: z.number().int().positive().optional(),
  escalate: z.string().optional(), status: z.enum(['active', 'suspended']).default('active'),
});
export type Issue = z.infer<typeof IssueSchema>;

export function buildCatalog(items: unknown[]): Map<string, Issue> {
  const issues = z.array(IssueSchema).parse(items);
  return new Map(issues.map((i) => [i.id, i]));
}
