import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";

const LazyApp = lazy(() => import("./App").then(m => ({ default: m.App })));
const LazyCompanion = lazy(() => import("./components/Companion").then(m => ({ default: m.Companion })));
const isCompanion = new URLSearchParams(location.search).has("companion");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {isCompanion ? <LazyCompanion /> : <LazyApp />}
    </Suspense>
  </React.StrictMode>
);
