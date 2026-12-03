"use strict";

// Run locally by the adult account owner after NAIVORA has started once.
// The command can change only the admin_enabled flag for the entered email.
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

async function main() {
    const action = String(process.argv[2] || "").toLowerCase();
    if (!["grant", "revoke"].includes(action)) {
        throw new Error("Choose an action: node grant-naivora-admin.js grant  OR  node grant-naivora-admin.js revoke");
    }

    const db = new DatabaseSync(path.join(__dirname, "database", "naivora.db"));
    const rl = readline.createInterface({ input: stdin, output: stdout });
    try {
        const email = (await rl.question("Enter the existing email account to update: ")).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid account email.");
        const expected = action === "grant" ? "GRANT ADMIN" : "REVOKE ADMIN";
        if ((await rl.question(`An adult account owner should confirm. Type ${expected}: `)).trim() !== expected) {
            throw new Error("Confirmation did not match; no account was changed.");
        }

        const account = db.prepare(`
            SELECT id, password_hash
            FROM users
            WHERE email = ? COLLATE NOCASE AND provider = 'email'
        `).get(email);
        if (!account || !account.password_hash) throw new Error("No password-based account matched; no account was changed.");

        const databasePath = path.join(__dirname, "database", "naivora.db");
        const backupPath = `${databasePath}.before-admin-access-${Date.now()}.bak`;
        fs.copyFileSync(databasePath, backupPath, fs.constants.COPYFILE_EXCL);

        db.exec("BEGIN IMMEDIATE");
        try {
            const result = db.prepare("UPDATE users SET admin_enabled = ? WHERE id = ?")
                .run(action === "grant" ? 1 : 0, account.id);
            if (result.changes !== 1) throw new Error("The account role could not be updated.");
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        stdout.write(action === "grant" ? "Admin access enabled. The account password is still required each time the dashboard loads.\n" : "Admin access revoked. Existing sessions lose dashboard access immediately.\n");
    } finally {
        rl.close();
        db.close();
    }
}

main().catch(error => {
    console.error(error.message || "Admin role was not changed.");
    process.exitCode = 1;
});
