# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Anyone with a plan they need to show other people. That includes project managers, but also founders, marketers, operations people and others. They have a list of events and dates, and need a polished timeline or chart to present.

## Product Purpose

Roadmap turns a table of events into a presentable timeline. People type events or paste them from a spreadsheet, choose a layout, apply their branding, and download the result.

It succeeds when someone who is not a designer gets a timeline they are happy to present, with less effort than building it in PowerPoint.

## Positioning

An easier way than PowerPoint's own tools to create a polished timeline or chart to present. The user edits a table and Roadmap draws the timeline, so nothing is placed by hand.

## Operating Context

- Source material often starts in Excel or Google Sheets. Rows can be pasted in, and a template can be downloaded.
- The output goes into slides, email and documents. PNG drops into PowerPoint; SVG can be converted to editable shapes there.
- Roadmap is one of the free AxlePM tools. It lives at axlepm.com/timeline and shares a header, a footer and saved branding with the others.

## Capabilities and Constraints

Confirmed constraint:

- The tool stays free and usable without signing up.

Observed in the current code:

- Three timeline styles: Milestone line, Gantt and Swimlanes.
- Events have a name, start date, optional end date, status and optional workstreams. Hours and minutes are optional.
- Statuses are editable color categories. Workstreams can be renamed, recolored and filtered.
- Events can be edited in the table or by clicking them on the chart.
- Branding covers primary and secondary fonts, colors, presets and a logo.
- Downloads: PNG, SVG and HTML.
- Work is saved in the browser. It can also be saved to a .json file or copied as a project key.
- Custom fonts show in downloads only where they are installed.
- The app is a single plain HTML file, `index.html`, with no build step. Tests are in `tests/timeline.test.js`.
- Saving to an account exists but is hidden until it launches.

Terminology: the tool is "Roadmap"; what it makes is a "timeline". Use "events", "workstreams" and "Milestone line" as they appear in the interface.

Undecided:

- Whether the single-file, no-build setup must be kept.

## Brand Commitments

- Names: Roadmap (tool) and AxlePM (family).
- The AxlePM logo is inline in the header of `index.html`.
- Undecided: whether the shared AxlePM header and footer are fixed. Check before changing them, because other tools use them too.

## Evidence on Hand

- The built-in example timeline and the live tool itself.
- No testimonials, user numbers, case studies or press are in the repo. Do not invent any.

## Product Principles

1. The timeline is the point: judge changes by how good the result looks when presented.
2. Easier than PowerPoint: remove steps and manual placement before adding options.
3. Make sense to anyone with a plan, without project management knowledge.
4. Never put sign-up or payment between a person and their timeline.

## Accessibility & Inclusion

No formal standard has been chosen. The current tests cover field labels and keyboard use of the File menu; do not regress these.
