/**
 * Product review desk: the Review Room page (static/app/review.html, served by
 * /369mart/review/app) shown full size. That page reads and writes through the
 * /369mart/admin/review routes with the signed-in session.
 *
 * While the page is on its Review room it tells us so (postMessage from the
 * same site), and the top bar of the back office is hidden for a full screen.
 */
import { Component, onMounted, onWillUnmount } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { standardActionServiceProps } from "@web/webclient/actions/action_service";

const FULL = "o_rv_fullscreen";

export class ReviewDesk extends Component {
    static template = "mart369_product_review.ReviewDesk";
    static props = { ...standardActionServiceProps };

    setup() {
        this.onMessage = (ev) => {
            if (ev.origin !== window.location.origin) {
                return;
            }
            const data = ev.data;
            if (data && data.mart369Review === "room") {
                document.body.classList.toggle(FULL, !!data.on);
            }
        };
        onMounted(() => window.addEventListener("message", this.onMessage));
        onWillUnmount(() => {
            window.removeEventListener("message", this.onMessage);
            document.body.classList.remove(FULL);
        });
    }
}

registry.category("actions").add("mart369_product_review.desk", ReviewDesk);
