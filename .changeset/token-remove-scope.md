---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Fixed: removing a project token checks that the token belongs to that project

Token removal now matches the project as well as the id: `TokenModel.remove(projectId, id)` answers whether anything was removed, and both token-removal routes answer 404 when nothing was. Adds a route-table test of project isolation for every route that names an object.
