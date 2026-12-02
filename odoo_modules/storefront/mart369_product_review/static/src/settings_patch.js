/** Settings > Products: the three shop switches (a price, a photo, stock)
 * move to Product review > Settings while this module is installed. They are
 * the same saved switches, so here the list is emptied and a short line says
 * where they went.
 */

import { patch } from "@web/core/utils/patch";
import { SettingsDesk } from "@mart369_payment/desk/settings_desk";

patch(SettingsDesk.prototype, {
    setup() {
        super.setup(...arguments);
        this.VISIBILITY = [];
    },
});
