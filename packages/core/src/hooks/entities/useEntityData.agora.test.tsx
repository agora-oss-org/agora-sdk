// New in the Agora fork — no upstream counterpart.
// Agora-only tests: the entity context's delete (divergence #9).
import { describe, it, expect, afterEach } from "vitest";
import { act, waitFor } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks, makeEntity } from "../../test-utils";
import useEntityData from "./useEntityData";
import {
  setEntityListEntities,
  selectEntityListEntities,
} from "../../store/slices/entityListsSlice";

afterEach(() => {
  resetAxiosMocks();
});

describe("useEntityData deleteEntity (Agora)", () => {
  it("takes the deleted entity out of every list in the store", async () => {
    const entity = makeEntity({ id: "entity-1" });
    const other = makeEntity({ id: "entity-2" });

    const { result, store, axiosPrivate } = renderHookWithAxios(() =>
      useEntityData({ entity }),
    );
    act(() => {
      store.dispatch(setEntityListEntities({ listId: "feed", entities: [entity, other] }));
      store.dispatch(setEntityListEntities({ listId: "space", entities: [entity] }));
      store.dispatch(setEntityListEntities({ listId: "profile", entities: [other] }));
    });

    axiosPrivate.mockResponse("delete", undefined, 204);
    await act(async () => {
      await result.current.deleteEntity();
    });

    const ids = (listId: string) =>
      selectEntityListEntities(store.getState(), listId).map((e) => e.id);
    expect(ids("feed")).toEqual(["entity-2"]);
    expect(ids("space")).toEqual([]);
    expect(ids("profile")).toEqual(["entity-2"]);
  });

  it("leaves the lists alone when the delete is refused", async () => {
    const entity = makeEntity({ id: "entity-1" });

    const { result, store, axiosPrivate } = renderHookWithAxios(() =>
      useEntityData({ entity }),
    );
    act(() => {
      store.dispatch(setEntityListEntities({ listId: "feed", entities: [entity] }));
    });

    axiosPrivate.mockError("delete", 403, { code: "entity/forbidden" });
    let error: unknown;
    await act(async () => {
      await result.current.deleteEntity().catch((err) => {
        error = err;
      });
    });
    expect(error).toMatchObject({ response: { status: 403 } });

    expect(result.current.entity).toEqual(entity);
    expect(selectEntityListEntities(store.getState(), "feed")).toHaveLength(1);
  });

  it("stays null and does not load the entity again when it was loaded by id", async () => {
    const entity = makeEntity({ id: "entity-1" });

    const { result, axiosPrivate, axiosPublic } = renderHookWithAxios(
      () => useEntityData({ entityId: "entity-1" }),
      {
        beforeRender: ({ axiosPrivate, axiosPublic }) => {
          axiosPrivate.mockResponse("get", entity);
          axiosPublic.mockResponse("get", entity);
        },
      },
    );
    await waitFor(() => expect(result.current.entity).toEqual(entity));

    const gets = () => axiosPrivate.calls("get").length + axiosPublic.calls("get").length;
    const before = gets();

    axiosPrivate.mockResponse("delete", undefined, 204);
    await act(async () => {
      await result.current.deleteEntity();
    });
    // Let the fetch effect run on the changed entity.
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.entity).toBeNull();
    expect(gets()).toBe(before);
  });
});
