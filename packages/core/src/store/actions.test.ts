import { describe, it, expect } from "vitest";

import { makeReplykeStore } from "../test-utils";
import { resetAccountScopedState } from "./actions";
import { setUnreadSummary } from "./slices/chatSlice";
import { initializeList as initializeEntityList } from "./slices/entityListsSlice";
import { initializeList as initializeSpaceList } from "./slices/spaceListsSlice";
import { setCurrentCollection, resetCollections } from "./slices/collectionsSlice";
import {
  setUnreadCount,
  resetNotifications,
  loadMore,
} from "./slices/appNotificationsSlice";
import { initializeTableView } from "./slices/tablesSlice";

/**
 * Every hand-rolled feature slice must return to its initial state when the
 * active account changes.
 *
 * Asserted ONE SLICE PER TEST on purpose. An aggregate "the whole replyke state
 * matches initial" assertion reports a single anonymous failure; these name the
 * slice that forgot to subscribe, which is the realistic future regression —
 * someone adds a slice and never wires the `extraReducers` case.
 */
describe("resetAccountScopedState", () => {
  it("resets the chat slice", () => {
    const store = makeReplykeStore();
    store.dispatch(
      setUnreadSummary({ totalUnread: 12, unreadConversationCount: 7 })
    );
    expect(store.getState().replyke.chat.unreadConversationCount).toBe(7);

    store.dispatch(resetAccountScopedState());

    expect(store.getState().replyke.chat.unreadConversationCount).toBeNull();
    expect(store.getState().replyke.chat.totalUnreadCount).toBeNull();
  });

  it("resets the entityLists slice", () => {
    const store = makeReplykeStore();
    store.dispatch(initializeEntityList({ listId: "feed" }));
    expect(store.getState().replyke.entityLists.lists.feed).toBeDefined();

    store.dispatch(resetAccountScopedState());

    expect(store.getState().replyke.entityLists.lists).toEqual({});
  });

  it("resets the spaceLists slice", () => {
    const store = makeReplykeStore();
    store.dispatch(initializeSpaceList({ listId: "spaces" }));
    expect(store.getState().replyke.spaceLists.lists.spaces).toBeDefined();

    store.dispatch(resetAccountScopedState());

    expect(store.getState().replyke.spaceLists.lists).toEqual({});
  });

  it("resets the collections slice", () => {
    const store = makeReplykeStore();
    store.dispatch(
      setCurrentCollection({ id: "col-1", name: "Saved" } as never)
    );
    expect(
      store.getState().replyke.collections.currentCollectionId
    ).not.toBeNull();

    store.dispatch(resetAccountScopedState());

    expect(store.getState().replyke.collections.currentCollectionId).toBeNull();
    expect(store.getState().replyke.collections.collectionsById).toEqual({});
  });

  it("resets the appNotifications slice", () => {
    const store = makeReplykeStore();
    store.dispatch(setUnreadCount(9));
    expect(store.getState().replyke.appNotifications.unreadCount).toBe(9);

    store.dispatch(resetAccountScopedState());

    expect(store.getState().replyke.appNotifications.unreadCount).toBe(0);
    expect(store.getState().replyke.appNotifications.notifications).toEqual([]);
  });

  it("resets the tables slice", () => {
    const store = makeReplykeStore();
    store.dispatch(initializeTableView({ tableName: "orders" }));
    expect(store.getState().replyke.tables.views.orders).toBeDefined();

    store.dispatch(resetAccountScopedState());

    expect(store.getState().replyke.tables.views).toEqual({});
  });

  it("leaves the pre-existing per-slice reset actions working unchanged", () => {
    // Both are publicly reachable through exported hooks
    // (`useCollectionsActions` / `useAppNotificationsActions`), so the shared
    // action must not have replaced them.
    const store = makeReplykeStore();

    store.dispatch(setCurrentCollection({ id: "col-1", name: "Saved" } as never));
    store.dispatch(resetCollections());
    expect(store.getState().replyke.collections.currentCollectionId).toBeNull();

    // `resetNotifications` is deliberately narrower than the account-scoped
    // reset — it clears the list and paging but leaves `unreadCount` alone.
    // That difference must survive.
    store.dispatch(setUnreadCount(4));
    store.dispatch(loadMore());
    store.dispatch(resetNotifications());
    expect(store.getState().replyke.appNotifications.notifications).toEqual([]);
    expect(store.getState().replyke.appNotifications.page).toBe(1);
    expect(store.getState().replyke.appNotifications.unreadCount).toBe(4);
  });
});
