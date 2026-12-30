// New in the Agora fork — no upstream counterpart.
// Agora-only tests: an entity list's create with images or files, and its delete taking the
// entity out of every list (divergence #9).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";

import {
  renderHookWithStore,
  stubFetchMock,
  unstubFetchMock,
  jsonResponse,
  mockAxiosPrivate,
  resetAxiosMocks,
  type AxiosMockHandle,
  type FetchMockHandle,
} from "../../test-utils";
import { useEntityListActions } from "./useEntityListActions";
import useEntityList from "./useEntityList";
import {
  initializeList,
  selectEntityListEntities,
  setEntityListEntities,
} from "../../store/slices/entityListsSlice";
import { makeEntity } from "../../test-utils";

let fetchHandle: FetchMockHandle;
let axiosPrivate: AxiosMockHandle;

beforeEach(() => {
  fetchHandle = stubFetchMock(async () => jsonResponse({}, 404));
  axiosPrivate = mockAxiosPrivate();
});

afterEach(() => {
  cleanup();
  unstubFetchMock();
  resetAxiosMocks();
});

const picture = () => new File(["x"], "one.jpg", { type: "image/jpeg" });
const stored = { id: "file-1", type: "image", originalPath: "https://media.test/one.jpg" };

describe("useEntityListActions createEntity with uploads (Agora)", () => {
  it("sends one multipart request with every field and puts the returned entity, files included, in the list", async () => {
    axiosPrivate.mockResponse("post", { id: "e1", title: "Hello", files: [stored] }, 201);
    const { result, store } = renderHookWithStore(() => useEntityListActions(), {
      projectId: "test-project",
    });
    act(() => void store.dispatch(initializeList({ listId: "feed" })));

    const mentions = [{ type: "user" as const, id: "user-2", username: "sam" }];
    let created: { id: string } | undefined;
    await act(async () => {
      created = await result.current.createEntity("feed", {
        title: "Hello",
        content: "words",
        spaceId: "space-1",
        sourceId: "source-1",
        foreignId: "foreign-1",
        mentions,
        images: { files: [picture(), { uri: "file:///two.jpg", name: "two.jpg" }], options: { mode: "multi-variant" } as never },
      });
    });

    expect(fetchHandle.calls()).toHaveLength(0);
    const [call] = axiosPrivate.calls("post");
    expect(axiosPrivate.calls("post")).toHaveLength(1);
    expect(call.url).toBe("/test-project/entities");
    expect(call.config?.headers).toMatchObject({ "Content-Type": "multipart/form-data" });

    const form = call.body as FormData;
    expect(form.get("title")).toBe("Hello");
    expect(form.get("content")).toBe("words");
    expect(form.get("spaceId")).toBe("space-1");
    expect(form.get("sourceId")).toBe("source-1");
    expect(form.get("foreignId")).toBe("foreign-1");
    expect(JSON.parse(form.get("mentions") as string)).toEqual(mentions);
    expect(form.getAll("images.files")).toHaveLength(2);
    expect(JSON.parse(form.get("images.options") as string)).toEqual({ mode: "multi-variant" });
    expect(form.has("insertPosition")).toBe(false);

    expect(created?.id).toBe("e1");
    const [inList] = selectEntityListEntities(store.getState(), "feed");
    expect(inList.id).toBe("e1");
    expect(inList.files).toEqual([stored]);
  });

  it("honours insertPosition and sends files", async () => {
    fetchHandle.fetchMock.mockResolvedValueOnce(jsonResponse({ id: "e1" }, 201));
    axiosPrivate.mockResponse("post", { id: "e2" }, 201);
    const { result, store } = renderHookWithStore(() => useEntityListActions(), {
      projectId: "test-project",
    });
    act(() => void store.dispatch(initializeList({ listId: "feed" })));

    await act(async () => {
      await result.current.createEntity("feed", { title: "First" });
      await result.current.createEntity("feed", {
        title: "Second",
        insertPosition: "last",
        files: { files: [new File(["x"], "notes.pdf")] },
      });
    });

    expect(selectEntityListEntities(store.getState(), "feed").map((e) => e.id)).toEqual(["e1", "e2"]);
    const form = axiosPrivate.calls("post")[0].body as FormData;
    expect((form.get("files.files") as File).name).toBe("notes.pdf");
  });

  it("with empty images and files it is the JSON request it always was", async () => {
    fetchHandle.fetchMock.mockResolvedValueOnce(jsonResponse({ id: "e1" }, 201));
    const { result } = renderHookWithStore(() => useEntityListActions(), {
      projectId: "test-project",
    });

    await act(async () => {
      await result.current.createEntity("feed", { title: "Hello", images: { files: [] }, files: { files: [] } });
    });

    expect(axiosPrivate.calls("post")).toHaveLength(0);
    expect(fetchHandle.calls()).toHaveLength(1);
  });

  it("rejects when the upload fails and adds nothing to the list", async () => {
    axiosPrivate.mockError("post", 413, { code: "storage/too-large" });
    const { result, store } = renderHookWithStore(() => useEntityListActions(), {
      projectId: "test-project",
    });
    act(() => void store.dispatch(initializeList({ listId: "feed" })));

    await expect(
      result.current.createEntity("feed", { title: "Hello", images: { files: [picture()] } }),
    ).rejects.toMatchObject({ response: { status: 413 } });
    expect(selectEntityListEntities(store.getState(), "feed")).toEqual([]);
  });
});

describe("useEntityList createEntity with images (Agora)", () => {
  it("sends the images with the list's own sourceId and spaceId", async () => {
    fetchHandle.fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: [], pagination: { page: 1, pageSize: 10, totalPages: 1, totalItems: 0, hasMore: false } }),
    );
    const { result } = renderHookWithStore(() => useEntityList({ listId: "feed" }), {
      projectId: "test-project",
    });
    act(() =>
      result.current.fetchEntities({}, undefined, { sourceId: "source-1", spaceId: "space-1" }, { fetchImmediately: true }),
    );
    await waitFor(() => expect(result.current.sourceId).toBe("source-1"));

    axiosPrivate.mockResponse("post", { id: "e1", files: [stored] }, 201);
    await act(async () => {
      await result.current.createEntity({ title: "Hello", images: { files: [picture()] } });
    });

    const form = axiosPrivate.calls("post")[0].body as FormData;
    expect(form.get("sourceId")).toBe("source-1");
    expect(form.get("spaceId")).toBe("space-1");
    expect(form.getAll("images.files")).toHaveLength(1);
    expect(result.current.entities[0].files).toEqual([stored]);
  });
});

describe("useEntityListActions deleteEntity (Agora)", () => {
  it("takes the entity out of every list that holds it, not only the one named", async () => {
    const entity = makeEntity({ id: "e1" });
    const other = makeEntity({ id: "e2" });
    const { result, store } = renderHookWithStore(() => useEntityListActions(), {
      projectId: "test-project",
    });
    act(() => {
      store.dispatch(setEntityListEntities({ listId: "feed", entities: [entity, other] }));
      store.dispatch(setEntityListEntities({ listId: "space", entities: [entity] }));
      store.dispatch(setEntityListEntities({ listId: "profile", entities: [other, entity] }));
    });

    fetchHandle.fetchMock.mockResolvedValueOnce(
      new Response("OK", { status: 200, headers: { "content-type": "text/plain" } }),
    );
    await act(async () => {
      await result.current.deleteEntity("space", { entityId: "e1" });
    });

    const ids = (listId: string) =>
      selectEntityListEntities(store.getState(), listId).map((e) => e.id);
    expect(ids("feed")).toEqual(["e2"]);
    expect(ids("space")).toEqual([]);
    expect(ids("profile")).toEqual(["e2"]);
  });

  it("leaves every list alone when the delete is refused", async () => {
    const entity = makeEntity({ id: "e1" });
    const { result, store } = renderHookWithStore(() => useEntityListActions(), {
      projectId: "test-project",
    });
    act(() => {
      store.dispatch(setEntityListEntities({ listId: "feed", entities: [entity] }));
      store.dispatch(setEntityListEntities({ listId: "space", entities: [entity] }));
    });

    fetchHandle.fetchMock.mockResolvedValueOnce(jsonResponse({ code: "entity/forbidden" }, 403));
    await expect(
      result.current.deleteEntity("space", { entityId: "e1" }),
    ).rejects.toBeTruthy();

    expect(selectEntityListEntities(store.getState(), "feed")).toHaveLength(1);
    expect(selectEntityListEntities(store.getState(), "space")).toHaveLength(1);
  });
});
