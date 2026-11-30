# FluxScope · Taste

A separate browser UI design experiment inspired by [Taste Skill 2.5.1](https://github.com/Leonxlnx/taste-skill/blob/main/skills/taste-skill/SKILL.md).

- Entry: `site/taste.html`; the original `site/index.html` retains its own theme and now shares the live observation layout. The local application is unchanged.
- Use the existing real FluxScope inference, plotting, import, export and replay implementation, not mock data or a replacement model.
- The page uses the original stylesheet as a structural base and a new token/interaction layer, a metric-first layout, a distinct readout, and light/dark themes.
- The two copied browser scripts differ from the originals only in their storage namespaces. The separate IndexedDB and workspace key prevent clearing resources in one edition from affecting the other. Both use the same worker code and sample files.
- The existing GitHub Pages workflow publishes the entire site directory. No deployment configuration changes.
- Taste Skill is adapted to a data-intensive application; landing-page hero, photos, marketing sections and decorative effects are intentionally omitted. Its full automated finish gate has not been run. Browser interaction and responsive visual regression still require verification.
- Future changes to the shared implementation must be synced to both copied scripts while retaining the namespace changes.

## Live viewport adjustment

The desktop observation area now groups prediction, readout, metrics, input signals and run profile into a viewport-height layout. Extra output-target charts appear below the live area; a long list of input signals scrolls inside its own panel. Very short and narrow screens retain a scrollable layout. Both online versions share `site/live-layout.css`; their separate styles, storage namespaces and inference logic remain unchanged. Browser visual testing remains pending.

## Shared live layout

Both online versions now use the same viewport layout and preserve their separate visual themes. The Taste browser title is `FluxScope · Taste` and its sidebar no longer displays Edition. The layout uses the existing workspace height instead of hard-coding one header height. Additional targets remain below the live area; on very short or narrow screens scrolling is retained for readability.
