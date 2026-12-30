// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — reports a failed load (loadFailed, errorStatus)
// and adds refetch (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback, useEffect, useRef, useState } from "react";
import { useReplykeDispatch } from "../../../store/hooks";
import { setConversation } from "../../../store/slices/chatSlice";
import { Conversation } from "../../../interfaces/models/Conversation";
import useAxiosPrivate from "../../../config/useAxiosPrivate";
import useProject from "../../projects/useProject";
import { handleError } from "../../../utils/handleError";

export interface UseFetchSpaceConversationProps {
  spaceId: string;
}

export interface UseFetchSpaceConversationValues {
  conversation: Conversation | null;
  loading: boolean;
  /** Agora: true when the last load failed. False before the first load and after a success. */
  loadFailed: boolean;
  /** Agora: the HTTP status of the failed load, or null (no failure, or no response at all). */
  errorStatus: number | null;
  /** Agora: load the space's conversation again. Never rejects; read `loadFailed` after. */
  refetch: () => Promise<void>;
}

function useFetchSpaceConversation({
  spaceId,
}: UseFetchSpaceConversationProps): UseFetchSpaceConversationValues {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();
  const axios = useAxiosPrivate();

  const [conversation, setLocalConversation] = useState<Conversation | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);

  // Agora: only the newest request may write, so a slow answer for a space the screen has
  // left cannot overwrite the current one.
  const latestRequest = useRef(0);

  const refetch = useCallback(async () => {
    if (!projectId || !spaceId) return;

    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const response = await axios.get(
        `/${projectId}/spaces/${spaceId}/conversation`
      );
      if (request !== latestRequest.current) return;
      const data = response.data as Conversation;
      dispatch(setConversation(data));
      setLocalConversation(data);
      setLoadFailed(false);
      setErrorStatus(null);
    } catch (err) {
      if (request !== latestRequest.current) return;
      handleError(err, "Failed to load space conversation");
      setLoadFailed(true);
      setErrorStatus(
        (err as { response?: { status?: number } })?.response?.status ?? null
      );
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [projectId, spaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { conversation, loading, loadFailed, errorStatus, refetch };
}

export default useFetchSpaceConversation;
