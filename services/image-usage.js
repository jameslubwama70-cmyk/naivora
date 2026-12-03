const { randomUUID } = require("crypto");
const db = require("../database/db");

const CLOUDFLARE_DAILY_LIMIT = 10000;

function getKampalaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Kampala",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return {
    day: `${values.year}-${values.month}-${values.day}`,
    month: `${values.year}-${values.month}`
  };
}

function setting(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function reserveCloudflare(userId) {
  if (!userId) return null;

  const { day } = getKampalaDate();
  const reservationId = randomUUID();

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      DELETE FROM cloudflare_image_reservations
      WHERE julianday(created_at) < julianday('now', '-2 hours')
    `).run();

    db.prepare(`
      UPDATE global_image_usage
      SET reserved_count = (
        SELECT COUNT(*)
        FROM cloudflare_image_reservations r
        WHERE r.usage_date = global_image_usage.usage_date
      )
    `).run();

    db.prepare(`
      INSERT OR IGNORE INTO global_image_usage
      (usage_date, cloudflare_count, reserved_count)
      VALUES (?, 0, 0)
    `).run(day);

    const usage = db.prepare(`
      SELECT cloudflare_count, reserved_count
      FROM global_image_usage
      WHERE usage_date = ?
    `).get(day);

    if (usage.cloudflare_count + usage.reserved_count >= CLOUDFLARE_DAILY_LIMIT) {
      db.exec("COMMIT");
      return null;
    }

    db.prepare(`
      INSERT INTO cloudflare_image_reservations
      (reservation_id, user_id, usage_date)
      VALUES (?, ?, ?)
    `).run(reservationId, userId, day);

    db.prepare(`
      UPDATE global_image_usage
      SET reserved_count = reserved_count + 1
      WHERE usage_date = ?
    `).run(day);

    db.exec("COMMIT");
    return { reservationId, userId, day };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function settleCloudflare(reservation) {
  if (!reservation) return false;

  db.exec("BEGIN IMMEDIATE");
  try {
    const removed = db.prepare(`
      DELETE FROM cloudflare_image_reservations
      WHERE reservation_id = ? AND user_id = ? AND usage_date = ?
    `).run(
      reservation.reservationId,
      reservation.userId,
      reservation.day
    );

    if (removed.changes !== 1) {
      db.exec("COMMIT");
      return false;
    }

    db.prepare(`
      UPDATE global_image_usage
      SET reserved_count = MAX(0, reserved_count - 1),
          cloudflare_count = cloudflare_count + 1
      WHERE usage_date = ?
    `).run(reservation.day);

    db.prepare(`
      INSERT INTO image_provider_usage
      (user_id, usage_date, cloudflare_count)
      VALUES (?, ?, 1)
      ON CONFLICT(user_id, usage_date)
      DO UPDATE SET cloudflare_count = cloudflare_count + 1
    `).run(reservation.userId, reservation.day);

    db.exec("COMMIT");
    return true;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function releaseCloudflare(reservation) {
  if (!reservation) return false;

  db.exec("BEGIN IMMEDIATE");
  try {
    const removed = db.prepare(`
      DELETE FROM cloudflare_image_reservations
      WHERE reservation_id = ? AND user_id = ? AND usage_date = ?
    `).run(
      reservation.reservationId,
      reservation.userId,
      reservation.day
    );

    if (removed.changes === 1) {
      db.prepare(`
        UPDATE global_image_usage
        SET reserved_count = MAX(0, reserved_count - 1)
        WHERE usage_date = ?
      `).run(reservation.day);
    }

    db.exec("COMMIT");
    return removed.changes === 1;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function reserveOpenAIImageBudget(userId) {
  if (!userId) return null;

  const { day, month } = getKampalaDate();
  const amount = setting("OPENAI_IMAGE_RESERVATION_USD", 0.25);
  const dailyUserLimit = setting("OPENAI_IMAGE_MAX_DAILY_USD_PER_USER", 1);
  const monthlyUserLimit = setting("OPENAI_IMAGE_MAX_MONTHLY_USD_PER_USER", 5);
  const dailyGlobalLimit = setting("OPENAI_IMAGE_MAX_DAILY_USD_GLOBAL", 20);
  const reservationId = randomUUID();

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      DELETE FROM image_budget_reservations
      WHERE julianday(created_at) < julianday('now', '-2 hours')
    `).run();

    const userDaily = db.prepare(`
      SELECT
        COALESCE((SELECT SUM(cost_usd) FROM image_budget_usage
          WHERE user_id = ? AND usage_date = ?), 0) +
        COALESCE((SELECT SUM(reserved_usd) FROM image_budget_reservations
          WHERE user_id = ? AND usage_date = ?), 0) AS total
    `).get(userId, day, userId, day).total;

    const userMonthly = db.prepare(`
      SELECT
        COALESCE((SELECT SUM(cost_usd) FROM image_budget_usage
          WHERE user_id = ? AND month_key = ?), 0) +
        COALESCE((SELECT SUM(reserved_usd) FROM image_budget_reservations
          WHERE user_id = ? AND month_key = ?), 0) AS total
    `).get(userId, month, userId, month).total;

    const globalDaily = db.prepare(`
      SELECT
        COALESCE((SELECT SUM(cost_usd) FROM image_budget_usage
          WHERE usage_date = ?), 0) +
        COALESCE((SELECT SUM(reserved_usd) FROM image_budget_reservations
          WHERE usage_date = ?), 0) AS total
    `).get(day, day).total;

    if (
      userDaily + amount > dailyUserLimit ||
      userMonthly + amount > monthlyUserLimit ||
      globalDaily + amount > dailyGlobalLimit
    ) {
      db.exec("COMMIT");
      return null;
    }

    db.prepare(`
      INSERT INTO image_budget_reservations
      (reservation_id, user_id, usage_date, month_key, reserved_usd)
      VALUES (?, ?, ?, ?, ?)
    `).run(reservationId, userId, day, month, amount);

    db.exec("COMMIT");
    return { reservationId, userId, day, month, amount };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function settleOpenAIImageBudget(reservation) {
  if (!reservation) return false;

  db.exec("BEGIN IMMEDIATE");
  try {
    const removed = db.prepare(`
      DELETE FROM image_budget_reservations
      WHERE reservation_id = ? AND user_id = ?
    `).run(reservation.reservationId, reservation.userId);

    if (removed.changes !== 1) {
      db.exec("COMMIT");
      return false;
    }

    db.prepare(`
      INSERT INTO image_budget_usage
      (user_id, usage_date, month_key, cost_usd, provider)
      VALUES (?, ?, ?, ?, 'OpenAI')
    `).run(
      reservation.userId,
      reservation.day,
      reservation.month,
      reservation.amount
    );

    db.exec("COMMIT");
    return true;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function releaseOpenAIImageBudget(reservation) {
  if (!reservation) return false;

  return db.prepare(`
    DELETE FROM image_budget_reservations
    WHERE reservation_id = ? AND user_id = ?
  `).run(reservation.reservationId, reservation.userId).changes === 1;
}

module.exports = {
  getKampalaDate,
  reserveCloudflare,
  settleCloudflare,
  releaseCloudflare,
  reserveOpenAIImageBudget,
  settleOpenAIImageBudget,
  releaseOpenAIImageBudget
};
