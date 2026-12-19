# Module pattern
Each domain module should contain:
- `*.routes.ts`: endpoint declarations
- `*.controller.ts`: HTTP request/response handling
- `*.service.ts`: business rules and orchestration
- `*.repository.ts`: MongoDB queries

Create the same structure for categories, orders, reviews, sellerApplications and analytics. Keep validation in schemas and never put database access in route files.
