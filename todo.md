# TODO

## Runtime Unification

- [ ] Continue converging `Character` and `WorldPack` into the same "runnable card" model.
- [ ] Keep differences limited to content semantics and defaults, not separate runtime systems.
- [ ] Review whether entry behavior should be fully unified once runtime coverage is complete.

## Package Compatibility

- [ ] Extend the same single-package import/export flow from `WorldPack` to `Character`.
- [ ] Support complete character packages with `character.json` plus `assets/`.
- [ ] Keep old JSON/PNG character imports compatible while adding ZIP package support.

## Runtime Assets

- [ ] Replace manual runtime asset URL entry with local asset picker workflows.
- [ ] Add deduplication and conflict handling for packaged asset imports.
- [ ] Review whether shared assets should be referenced or copied during package import.

## Runtime Page

- [ ] Keep refining mobile runtime layout density, especially message panel height and stage/media balance.
- [ ] Refine the runtime settings drawer into a more polished inspector-style panel.
- [ ] Improve visual treatment of `statusItems` and `quickActions` so configured runtime content reads as first-class UI.

## Data Model Cleanup

- [ ] Reassess whether `Worldbook` should remain pure lore-only or gain more structured runtime linkage metadata without becoming a runnable entity.
- [ ] Audit shared runtime fields and remove any fields that are no longer used in the actual page render path.

