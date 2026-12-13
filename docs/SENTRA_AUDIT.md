# sentra notes

i just dump stuff here when i forget what i changed. not a real changelog, bla bla.

## ui pass (dec 2026)

- density setting finally does something real. before it barely moved anything, now it scales the whole spacing base so compact/default/relaxed actually change padding and control sizes.
- appearance settings now get mirrored onto `<html>` instead of only `#app-container`, so dialogs/dropdowns/tooltips pick them up too. they were ignoring radius/motion/etc before.
- made animation speed affect framer motion as well, not just css. spinners stay spinning even when motion is off because a frozen spinner looks like the app is dead.
- contrast was kinda bad in a few places. bumped muted text on both themes and added an accent text tint because the raw accent was only ~4.2:1 on the background.
- z-index was all over the place (10000, 9999, 999...). put them into tokens: base/raised/sticky/overlay/modal/popover/toast/tooltip/system.
- added text-2xs/text-3xs instead of random 11px/10px/9px everywhere.
- killed some dead css and fixed scrollbar classes that were used but never defined.

## a11y stuff

- dialog got real aria-labelledby from its title, a labelled close button, and scrolls on short windows.
- dropdown is a proper combobox now with labelled trigger.
- connected missing label/id pairs, labelled segmented controls.
- hover-only actions also show on keyboard focus.

## errors / loading

- games/inventory/avatar show an error + retry instead of just empty when a query fails.
- each tab is wrapped in an error boundary so one broken view doesn't nuke the shell.

## perf

- 42 block imgs got loading=lazy and decoding=async.
- dev logs are behind import.meta.env.DEV now.
- stopped adding persistent will-change everywhere, only while pressing/hovering.

## gradients + snow

- accent gradients now follow the color picked in settings, and the text tint gets lightened/darkened until it's readable (4.5:1).
- brand wordmark lost the white->accent gradient, it looked kinda generic. solid text + a tiny accent dot now.
- active tabs get the gradient and a soft icon glow.
- there's a winter snowfall toggle in appearance. canvas based, pauses when the window is hidden, off for reduced motion, light theme uses a slate tint so you can see it.

## stuff that still sucks

- dmg packaging fails in bundle_dmg.sh. app builds fine, dmg doesn't. didn't chase it.
- live robux/play stuff can't be tested offline so its unverified.

## checks

- 608 renderer tests pass (serial, and now ci runs serial because parallel runs time out on loaded mac runners).
- rust lib tests pass, typecheck/lint/prettier clean.
- 50 ipc commands verified.
