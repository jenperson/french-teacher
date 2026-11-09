import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
import React from 'react';
import Root from './routes/__root.jsx';
import Index from './routes/index.jsx';
import Scan from './routes/scan.jsx';
import Reading from './routes/reading.jsx';
import Bank from './routes/bank.jsx';
import Flashcards from './routes/flashcards.jsx';
import Stories from './routes/stories.jsx';
import './styles.css';

const rootRoute = createRootRoute({ component: Root });
const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Index });
const scanRoute = createRoute({ getParentRoute: () => rootRoute, path: '/scan', component: Scan });
const readingRoute = createRoute({ getParentRoute: () => rootRoute, path: '/reading', component: Reading });
const bankRoute = createRoute({ getParentRoute: () => rootRoute, path: '/bank', component: Bank });
const flashcardsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/flashcards', component: Flashcards });
const storiesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/stories', component: Stories });

const routeTree = rootRoute.addChildren([indexRoute, scanRoute, readingRoute, bankRoute, flashcardsRoute, storiesRoute]);

export const router = createRouter({ routeTree });

export function getRouter() {
  return router;
}
