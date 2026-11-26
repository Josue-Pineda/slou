// Recording and projections resolve the same dated tiers, including an explicit
// return to the general table.
export const ATTENDANCE_PAY_SQL = (teacher: string, date: string, people: string) => `COALESCE(
  (SELECT json_extract(tier.value, '$.rateCents') FROM json_each(
    (SELECT tiers_json FROM teacher_pay_rules WHERE teacher_id = ${teacher} AND starts_on <= ${date} ORDER BY starts_on DESC LIMIT 1)
  ) tier WHERE json_extract(tier.value, '$.minPeople') <= ${people}
    ORDER BY json_extract(tier.value, '$.minPeople') DESC LIMIT 1),
  (SELECT rate_cents FROM pay_tiers WHERE min_people <= ${people} ORDER BY min_people DESC LIMIT 1), 0)`;

export const weeklyClassPay = (rateCents: number | null, alreadyEarned: boolean) => alreadyEarned ? 0 : rateCents ?? 0;
