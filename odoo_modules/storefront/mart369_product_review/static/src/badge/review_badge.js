/** The review dot with an eye, on the product page, grid and list.
 * Red: not checked yet. Orange: a question or sent back. Green: in the shop.
 * Tapping the eye opens a small card with the history, loaded only then.
 */

import { Component, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { usePopover } from "@web/core/popover/popover_hook";
import { standardFieldProps } from "@web/views/fields/standard_field_props";
import { deserializeDateTime, formatDateTime } from "@web/core/l10n/dates";

const RED = ["draft", "not_ready", "pending"];
const ORANGE = ["doubt", "rejected"];

function when(value) {
    return value ? formatDateTime(deserializeDateTime(value), { format: "dd MMM yyyy, h:mm a" }) : "";
}

class ReviewBadgeCard extends Component {
    static template = "mart369_product_review.ReviewBadgeCard";
    static props = { info: Object, close: { type: Function, optional: true } };
    get when() {
        return when;
    }
}

export class ReviewBadge extends Component {
    static template = "mart369_product_review.ReviewBadge";
    static props = { ...standardFieldProps };

    setup() {
        this.orm = useService("orm");
        this.popover = usePopover(ReviewBadgeCard, { position: "bottom" });
        this.state = useState({ loading: false });
    }

    get value() {
        return this.props.record.data[this.props.name] || "live";
    }

    get colour() {
        if (RED.includes(this.value)) return "red";
        if (ORANGE.includes(this.value)) return "orange";
        return "green";
    }

    get word() {
        return { red: "Pending review", orange: "Needs fix", green: "Reviewed" }[this.colour];
    }

    get hint() {
        const label = this.word;
        const created = this.props.record.data.create_date;
        return created ? `${label} – created ${formatDateTime(created, { format: "dd MMM, h:mm a" })}` : label;
    }

    async onEye(ev) {
        ev.stopPropagation();
        ev.preventDefault();
        if (this.popover.isOpen) {
            this.popover.close();
            return;
        }
        const id = this.props.record.resId;
        if (!id) return;
        const target = ev.currentTarget;
        this.state.loading = true;
        try {
            const info = await this.orm.call("product.template", "mart369_review_badge", [[id]]);
            this.popover.open(target, { info });
        } finally {
            this.state.loading = false;
        }
    }
}

registry.category("fields").add("mart369_review_badge", {
    component: ReviewBadge,
    displayName: "Review dot",
    supportedTypes: ["selection"],
    fieldDependencies: [{ name: "create_date", type: "datetime" }],
});
