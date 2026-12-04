/** Order messages in plain words (Settings > WhatsApp and Settings > Email).
 *
 * The shop stores a message with codes - %(ref)s, %(eta)s, %(link)s,
 * %(items)s - which nobody in a shop should have to type. The screen shows
 * them as {order number}, {delivery time}, {tracking link} and {items}, and
 * turns them back into the codes as you type, so what is saved is exactly
 * what it was.
 */

import { _t } from "@web/core/l10n/translation";

/** [code, words shown, button label] */
export const MESSAGE_WORDS = [
    ["ref", _t("order number"), _t("Order number")],
    ["eta", _t("delivery time"), _t("Delivery time")],
    ["link", _t("tracking link"), _t("Tracking link")],
    ["items", _t("items"), _t("Items")],
    ["shop", _t("shop name"), _t("Shop name")],
];

/** The six order steps, with a line saying when each is sent. */
export const MESSAGE_STEPS = [
    ["placed", _t("Order placed"), _t("Right after the customer orders.")],
    ["packed", _t("Packed"), _t("When the order is packed and waiting for a rider.")],
    ["shipped", _t("Shipped"), _t("When the order leaves the store.")],
    ["out", _t("Out for delivery"), _t("When the rider is on the way.")],
    ["delivered", _t("Delivered"), _t("When the customer has the order.")],
    ["cancelled", _t("Cancelled"), _t("When the order is cancelled.")],
];

/** "Order #%(ref)s" -> "Order #{order number}" */
export function toWords(text) {
    let out = text || "";
    for (const [code, words] of MESSAGE_WORDS) {
        out = out.split(`%(${code})s`).join(`{${words}}`);
    }
    return out;
}

/** "Order #{order number}" -> "Order #%(ref)s". Case and spaces inside the
 *  braces are forgiven; anything else in braces is left as typed. */
export function toCodes(text) {
    let out = text || "";
    for (const [code, words] of MESSAGE_WORDS) {
        const pattern = new RegExp(`\\{\\s*${words.replace(/\s+/g, "\\s+")}\\s*\\}`, "gi");
        out = out.replace(pattern, `%(${code})s`);
    }
    return out;
}

/** Sample values the preview fills in. */
export const SAMPLE = {
    ref: "1042",
    eta: _t("Arriving in about 30 minutes."),
    link: "https://shop.example/track/1042",
    items: _t("2 x Milk 1L, 1 x Bread"),
    shop: "369 Mart",
};

/** "Order #%(ref)s" -> "Order #1042", for the preview. */
export function toPreview(text) {
    let out = text || "";
    for (const [code] of MESSAGE_WORDS) {
        out = out.split(`%(${code})s`).join(SAMPLE[code]);
    }
    return out;
}

/** The e-mail's coloured band per step - the same as mail_layout.BANNERS:
 *  [headline, line, picture, steps done]. */
export const MAIL_BANNERS = {
    placed: [_t("Order confirmed"), _t("We'll let you know when it's packed."), "\u{1F6CD}️", 1],
    packed: [_t("Your order is packed"), _t("A rider will pick it up soon."), "\u{1F4E6}", 2],
    shipped: [_t("Your order has shipped"), _t("It is on its way to your area."), "\u{1F69A}", 3],
    out: [_t("Out for delivery"), _t("Your rider is on the way."), "\u{1F6F5}", 3],
    delivered: [_t("Delivered"), _t("Your invoice is attached."), "\u{1F3E0}", 4],
    cancelled: [_t("Order cancelled"), _t("Any money you paid is on its way back."), "❌", 0],
};

/** The step line under the band. */
export const MAIL_LINE = [_t("Placed"), _t("Packed"), _t("Out"), _t("Delivered")];
