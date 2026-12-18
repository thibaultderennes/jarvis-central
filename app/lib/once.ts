import { cache } from "react";
import { getItems, getProjects } from "./data";

// One read per request, shared by the layout (sidebar), the page and the helpers they call (React cache: deduped
// within one server render, never kept between requests).
/** Projects that aren't archived. */
export const projectsOnce = cache(() => getProjects());
/** Every item of the active projects (archived and paused ones left out). */
export const itemsOnce = cache(() => getItems());
