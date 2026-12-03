/** Settings > Email - the twin of Settings > WhatsApp, in the back office.
 *
 * The server already ships an `email` group (models/config.py); this only
 * shows a tab for it. The cards come from mart369_payment's MessageSteps,
 * with a subject line added.
 */

import { patch } from "@web/core/utils/patch";
import { _t } from "@web/core/l10n/translation";
import { SettingsDesk } from "@mart369_payment/desk/settings_desk";

patch(SettingsDesk.prototype, {
    get tabItems() {
        const tabs = super.tabItems;
        if (this.state.saved?.email) {
            // Right after WhatsApp when it is there, else before Alerts.
            const wa = tabs.findIndex((t) => t[0] === "whatsapp");
            tabs.splice(wa >= 0 ? wa + 1 : tabs.length - 1, 0, ["email", _t("Email"), null]);
        }
        return tabs;
    },
});
