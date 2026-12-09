# Community gallery patches

One file per patch, `patch-<issue number>.json`, made by the "Gallery submission"
workflow from a "Submit a patch" issue. Merging a submission pull request adds one here;
the "Gallery data" workflow then rebuilds `data/community-patches.json`, which the
gallery page (`community.html`) reads. To remove a patch, delete its file.

Fields: `id` (issue number), `title`, `pedal`, `link` (share link without `#`),
`genre`, `playingStyle`, `tone` (style ids, '' = none), `description`, `author`
(GitHub login), `added` (date). Likes live only in `data/community-patches.json`.
