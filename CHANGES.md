# Review fixes

1. **Port:** Docker Compose and `.env.example` both use host port 5433.
2. **Roles in the database:** composite foreign keys ensure `customer_id` is a customer and `provider_id` is a provider; only providers can be available.
3. **Seeding:** allowed only when `NODE_ENV` is `development` or `test`. Elsewhere `db:setup` applies the schema and skips seeding. Add `NODE_ENV=development` to an existing `.env`.
4. **Tests:** concurrent availability changes, direct database enforcement of assignment and role constraints, and seeding refusal.
