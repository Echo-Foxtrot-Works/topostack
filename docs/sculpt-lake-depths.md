# Sculpt lake depths

Approved design and acceptance criteria for the layered map editor.

A maker without a chart can click inside a lake, enter a depth, and drag the point until the contours look right. The result is an artistic interpretation. Identify generated designs as such in the editor, library, and project, even when the maker supplies measured depths.

## Entry and scope

In Custom data, rename the existing chart entry **Custom lake depths**. After lake selection, offer **Sculpt lake depths** and **Trace a printed chart**. Keep tracing available unchanged and share the saved chart library. Sculpting uses the mapped outline directly, without an upload or manual alignment.

Support closed freshwater polygons with usable geometry, including ponds, reservoirs, and lakes without a catalog ID. Exclude open coastlines, oceans, and rivers without closed boundaries. Fit the selected water body to a neutral canvas with distinct land and islands. Start with an empty outline and offer **Generate starting depths**.

## 1. Depth engine

- Compute a continuous lake floor. With one positive depth point, contours transition smoothly from the shoreline toward that point, the deepest location. Narrow coves stay shallow. Contours follow the outline, including concavities.
- Hold every shoreline and island boundary at zero. Respect exact point depths and constant depths along user-drawn lines. Adding or moving a constraint reshapes the surrounding floor while preserving other entered values. Zero-depth constraints can create sandbars without changing mapped land.
- Blend nearby deep points into shared basins. Separated deep points can form distinct holes with a shallower saddle between them. A shallow point or line can raise the saddle. Influence follows connected water around barriers. Never interpolate across land.
- Treat disconnected sections independently. Once sculpting begins, supply visibly identified automatic basins for untouched sections. Let the maker override each one.
- Default to automatic point influence. Allow an adjustable radius per point and width per line. Smaller influence makes localized features, larger influence produces broader transitions. Provide a continuous global slope slider from Gradual through Balanced to Steep, initially Balanced.
- Default to subtle natural variation, adjustable down to zero. Keep the pattern stable in map coordinates throughout edits. Preserve anchors and shorelines.
- Reject contradictory depths at the same location, including line crossings. Highlight where they conflict and allow correction by moving geometry or changing depth. Equal-depth intersections and steep gradients between distinct locations are valid. Keep constraints in water, including smoothed line segments.
- Generated contour paths are derived and cannot be edited directly.

## 2. Interactive editor

- Click water to open an autofocus depth input beside the point in project units. Remember the last entered depth and offer the interpolated value when available. Enter confirms. Hover reports the computed local depth.
- Click to select, double-click to edit depth, drag to move, and drag the selected point's influence ring to adjust radius. A drag updates contours live. Use a lightweight preview during movement and refine at full resolution on release without a visible jump in shape. Each completed drag is one undo step.
- In the depth line tool, click to add vertices and double-click or press Enter to finish. Smooth the path, then set depth and influence width. Support moving, inserting, and removing vertices.
- Shift-click or marquee-select multiple constraints. Move, delete, or adjust their depths together by a relative amount. Support Delete or Backspace, Escape to cancel or deselect, Cmd/Ctrl+Z to undo, and Cmd/Ctrl+Shift+Z to redo. Preserve normal text editing inside inputs.
- Support pan, zoom, and fit-to-view. Navigation gestures must not create points.
- Default to **2D Contours** with blue bands darkening with depth, contour lines, and subtle depth labels. Independently toggle shading, contours, labels, editing geometry, and influence radii. Switch to **3D Lake Floor** or **Layer Stack** without losing edits. Refresh previews automatically.

## 3. Intelligent generation

- Ask for maximum depth and Simple, Balanced (default), or Detailed complexity. Use shoreline geometry, islands, and available terrain to distribute editable points across basins, bays, channels, and saddles. Favor a small useful set of points. Complexity controls localized detail.
- **Generate another** replaces untouched automatic points while preserving manual and manually modified constraints. Persist the seed and which points are protected. Undo restores the previous arrangement.
- **Scale depths** previews old and new maxima, then proportionally changes all point and line depths on confirmation. Preserve relative shape and zero depths. This is an explicit edit to the design.

## 4. Project integration

### Preview and fabrication

**Design** links band count and depth interval. Changing either recalculates the other without changing the floor. **Project** uses the current shared sheet thresholds, depth mapping, smoothing, and minimum feature size. Show the difference in resulting layers before applying. Distinguish a representative stack from verified cut geometry.

**Fit to layers** targets a physical water layer count using a per-lake mapping. Show achievable counts given the current stack. Preserve original sculpted values, shared project settings, and other lakes. Warn about tiny pieces, narrow strips, and fragile details. Offer optional cleanup in preview without silently changing the design. Identify project-wide controls before changing them.

### Saving and applying

- Autosave a local draft after each completed edit. Resume after navigation or reopening. Keep drafts separate from finished designs.
- Store editable inputs, generation settings and seed, shoreline reference, and generated result together. Support naming, reopening, duplicating, renaming, and deleting multiple designs for one lake.
- **Save design** updates the library. **Save & apply** also assigns the saved version to the current project and regenerates terrain when available. Allow one active design per lake. Editing or saving a newer version leaves applied versions intact until explicitly reapplied.
- Cover the entire selected water body with generated depths when applied. Preserve original survey data, modeled depths, and prior overrides for restoration on removal.
- Include the applied version's editable design and result in project exports. A restored project must work without the original browser library. Account for the existing 24 MB project limit and report size failures before export. Keep existing traced charts compatible.

## Acceptance scenarios

1. Place one off-center 80 ft point in an irregular lake. Drag it through a narrow bay. Contours follow live, the point remains 80 ft, and one undo restores the original floor.
2. Add a second 80 ft point and a 10 ft ridge between them. Verify distinct deep regions, a shallow divide, and exact values after changing slope, influence, and variation.
3. Test a peninsula, an island, and disconnected water. Verify no shortcut across land, no flooded island, and independent automatic sections. Test an uncataloged pond.
4. Cross two lines of different depths and resolve the highlighted conflict. Verify equal-depth crossings work. Try a group move across land and verify invalid geometry cannot be committed.
5. Modify one automatic point, add a manual line, regenerate, undo, and reload. Verify protected edits and reproducibility. Switch views during refinement and verify the latest edit wins.
6. Compare eight design bands with a project producing fewer cuts. Verify the project preview against generated layers. Fit to an achievable count and confirm unchanged sculpted depths and neighboring lakes.
7. Apply version A, save version B, export the project, and reopen in a fresh library. Verify A remains editable and applied. Reapply a revision, remove it, and verify the previous lake data returns.
