/** @odoo-module **/
/* The live checklist under "Password" on the set / reset password page.
   Mirrors mart369_password_problems() in models/res_users.py; the server
   checks again, so this only helps the customer see what is missing. */

const COMMON = new Set([
    "123456789", "12345678", "1234567890", "123456789a", "123123123", "987654321",
    "password", "password1", "password12", "password123", "passw0rd", "p@ssw0rd",
    "qwerty123", "qwertyuiop", "qwerty12", "1q2w3e4r", "1qaz2wsx", "asdfghjkl",
    "iloveyou", "iloveyou1", "admin123", "administrator", "abc12345", "abcd1234",
    "welcome1", "welcome123", "letmein1", "sunshine", "princess", "football",
    "baseball", "superman", "trustno1", "whatever", "computer", "changeme",
    "monkey123", "dragon123", "master123", "login123", "test1234",
    "india123", "indian123", "mart369", "369mart", "369mart123", "mart369123",
    "369 mart", "369ai", "369ai123", "shopping", "shopping1",
]);
const SHOP = ["369mart", "mart369", "369 mart"];

function easy(low) {
    if (COMMON.has(low) || SHOP.some((w) => low.includes(w))) return true;
    if (new Set(low).size <= 2) return true;
    const steps = new Set();
    for (let i = 1; i < low.length; i++) steps.add(low.charCodeAt(i) - low.charCodeAt(i - 1));
    if (steps.size === 1 && (steps.has(1) || steps.has(-1))) return true;
    for (let size = 1; size <= low.length / 2; size++) {
        if (low.length % size === 0 && low.slice(0, size).repeat(low.length / size) === low) return true;
    }
    return false;
}

function personal(pw, values) {
    const low = pw.trim().toLowerCase();
    const squashed = low.replace(/\s+/g, "");
    const digits = pw.replace(/\D/g, "");
    return values.some((raw) => {
        const v = (raw || "").trim().toLowerCase();
        if (!v) return false;
        const parts = [v, v.split("@")[0], v.replace(/\s+/g, ""), ...v.replace(/[@.]/g, " ").split(/\s+/)];
        if (parts.some((p) => p.length >= 4 && (low.includes(p) || squashed.includes(p)))) return true;
        const num = v.replace(/\D/g, "");
        if (num.length >= 7 && !/[a-z]/.test(v)) {
            return digits.includes(num.slice(-8)) || (digits.length >= 7 && num.includes(digits));
        }
        return false;
    });
}

function wire(list) {
    const form = list.closest("form");
    const input = form && form.querySelector("input[name=password]");
    if (!input) return;
    const button = form.querySelector("button[type=submit]");
    const known = () => ["login", "name", "email", "phone"]
        .map((n) => form.querySelector(`input[name=${n}]`)?.value || "");
    const update = () => {
        const pw = input.value || "";
        const ok = {
            length: pw.length >= 8 && pw.length <= 64,
            common: !!pw.trim() && !easy(pw.trim().toLowerCase()),
            personal: !!pw.trim() && !personal(pw, known()),
        };
        for (const li of list.querySelectorAll("li[data-rule]")) {
            const good = ok[li.dataset.rule];
            li.classList.toggle("text-success", good);
            li.classList.toggle("text-muted", !good);
            li.querySelector(".o_mart369_tick").textContent = good ? "✓" : "○";
        }
        if (button) button.disabled = !(ok.length && ok.common && ok.personal);
    };
    form.addEventListener("input", update);
    update();
}

function start() {
    document.querySelectorAll(".o_mart369_pw_rules").forEach(wire);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
