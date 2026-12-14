"use client";

import { createContext } from "react";

// What the list screens' arrows tell the parts of the page that know nothing of them.

/** True while a new order is not saved: a delete would redraw the list and lose it. */
export const OrderLockContext = createContext(false);

/** Given by a list with arrows: the search box says whether it holds a text, and the arrows hide meanwhile. */
export const ListSearchContext = createContext<((isSearching: boolean) => void) | null>(null);
