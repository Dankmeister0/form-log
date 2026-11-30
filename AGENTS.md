# Repository Guidelines

## Project Structure

- dist/ contains the editable source and deployable static site. index.html is the entry point and styles.css handles layout and responsive styling.
- In dist/, exercises.js defines the exercise catalog and muscle ratings, anatomy.js renders the SVG muscle maps, and app.js handles calendar navigation, workout logging, storage, and progress.
- The browser favicon and iOS Home Screen icon live alongside index.html. The Sites manifest at form-log/.openai/hosting.json points to dist/.

## Local Development and Checks

Open dist/index.html in a browser for a quick preview. To serve the same files over HTTP, run the following command and visit http://127.0.0.1:8000/.

    python -m http.server 8000 --bind 127.0.0.1 --directory form-log/dist

The site is buildless. Run node --check form-log/dist/app.js to check JavaScript syntax and repeat for any changed script.

## Coding Style and Naming

Use two-space indentation, single-quoted JavaScript strings, and camelCase for JavaScript identifiers. Use kebab-case for exercise IDs and CSS classes. Keep asset links relative so the site works under a hosting subdirectory. Give new exercises unique IDs, short form instructions, and integer ratings from 1 to 5 using the existing muscle keys. Preserve existing exercise IDs because saved workout entries reference them.

## Testing

Use browser smoke tests for affected features. For logging changes, save a weighted set, reload, and check the saved entry, day muscle map, and progress view. For catalog changes, check search, exercise details, and the logging menu. Review layout changes at desktop and phone widths.

## Commits and Pull Requests

The Git history is empty. Use a short imperative commit subject, such as Add cable pull-through to exercise library. In pull requests, describe the user-visible change and the checks you ran. Link a related issue when available and include screenshots for visual changes.
