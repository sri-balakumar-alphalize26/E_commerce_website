"""The product reviewers' photo limit gets its own field (4 Dec 2026).

It shared `review_max_photos` with the customers' review photos by mistake,
so changing one changed the other. The new field starts with today's value.
"""


def migrate(cr, version):
    cr.execute("""
        SELECT 1 FROM information_schema.columns
         WHERE table_name = 'mart369_config' AND column_name = 'review_item_max_photos'
    """)
    if cr.fetchone():
        cr.execute("""
            UPDATE mart369_config SET review_item_max_photos = COALESCE(review_max_photos, 5)
             WHERE review_item_max_photos IS NULL OR review_item_max_photos = 5
        """)
