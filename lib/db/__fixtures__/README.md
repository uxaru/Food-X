# Parity fixtures

`campaign_parity.json` — 13 campaigns / 1,019 orders / 1,975 items / 505
payments, sampled from production over a **closed** date window
(2026-06-24 .. 2026-08-07).

Two properties matter:

- **Closed window.** Totals for past campaigns cannot drift, so the fixture stays
  reproducible. Diffing aggregates against *live* data is meaningless — real
  orders land between two reads and every number moves.
- **Trait coverage.** The sample was picked greedily to hit every observed
  combination of `payment_status`, `payment_term_snapshot`, `delivery_status`,
  plus orders carrying `collected_amount`, `promised_amount` and a rider — 14/14
  of the traits present in the full 82-campaign window, at a sixth of the size.
  One synthetic zero-order campaign is appended to exercise the `order_count > 0`
  guard in `is_settled`, which the sampled window happened not to contain.

`campaign_parity_sql.tsv` — the same fixture run through the
`campaign_summaries()` SQL function (migration 0031).

## Regenerating

Only needed when `aggregateCampaigns` or `campaign_summaries` changes shape.

```bash
createdb dl_parity
psql -d dl_parity -f supabase/migrations/0031_campaign_summaries_rpc.sql   # plus the tables it reads
# load campaign_parity.json into menus/orders/order_items/payments, then:
psql -d dl_parity -tAF$'\t' -c "select menu_id, order_count, … from campaign_summaries('<from>','<to>') order by menu_id;" \
  > lib/db/__fixtures__/campaign_parity_sql.tsv
```

Then run `npx vitest run lib/db/campaigns.parity.test.ts`.

**Confirm the test can fail** before trusting a green run — perturb one number in
the `.tsv` by 0.01 and check it goes red. It should name the campaign and column.
