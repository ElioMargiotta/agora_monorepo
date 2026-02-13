"use client";
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { gql, request } from 'graphql-request';

// Subgraph endpoint
const SUBGRAPH_URL = process.env.NEXT_PUBLIC_SUBGRAPH_URL;

// GraphQL queries
const GET_SPACES_BY_OWNER = gql`
  query GetSpacesByOwner($owner: Bytes!) {
    spaceCreateds(where: { owner: $owner }) {
      id
      spaceId
      ensName
      displayName
      owner
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_MEMBER_SPACES = gql`
  query GetMemberSpaces($member: Bytes!) {
    memberJoineds(where: { member: $member }) {
      spaceId
    }
  }
`;

const GET_MEMBER_SPACES_DETAILS = gql`
  query GetMemberSpacesDetails($spaceIds: [Bytes!]!) {
    spaceCreateds(where: { spaceId_in: $spaceIds }) {
      id
      spaceId
      ensName
      displayName
      owner
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_MEMBER_COUNTS = gql`
  query GetMemberCounts($spaceIds: [Bytes!]!) {
    memberJoineds(where: { spaceId_in: $spaceIds }) {
      spaceId
      member
      blockTimestamp
    }
  }
`;

const GET_ADMIN_SPACES = gql`
  query GetAdminSpaces($admin: Bytes!) {
    adminAddeds(where: { admin: $admin }) {
      spaceId
    }
  }
`;

const GET_ADMIN_SPACES_DETAILS = gql`
  query GetAdminSpacesDetails($spaceIds: [Bytes!]!) {
    spaceCreateds(where: { spaceId_in: $spaceIds }) {
      id
      spaceId
      ensName
      displayName
      owner
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_SPACE_BY_ENS = gql`
  query GetSpaceByEns($ensName: String!) {
    spaceCreateds(where: { ensName: $ensName }) {
      id
      spaceId
      ensName
      displayName
      owner
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_SPACE_BY_ID = gql`
  query GetSpaceById($spaceId: Bytes!) {
    spaceCreateds(where: { spaceId: $spaceId }) {
      id
      spaceId
      ensName
      displayName
      owner
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_ALL_SPACES = gql`
  query GetAllSpaces($first: Int = 100, $skip: Int = 0, $orderBy: SpaceCreated_orderBy = blockTimestamp, $orderDirection: OrderDirection = desc) {
    spaceCreateds(first: $first, skip: $skip, orderBy: $orderBy, orderDirection: $orderDirection) {
      id
      spaceId
      ensName
      displayName
      owner
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_LATEST_DISPLAY_NAME_UPDATES = gql`
  query GetLatestDisplayNameUpdates($spaceIds: [Bytes!]!) {
    spaceDisplayNameUpdateds(where: { spaceId_in: $spaceIds }, orderBy: blockTimestamp, orderDirection: desc) {
      spaceId
      newDisplayName
      blockTimestamp
    }
  }
`;

const GET_PROPOSALS_BY_SPACE = gql`
  query GetProposalsBySpace($spaceId: Bytes!) {
    proposalCreateds(where: { spaceId: $spaceId }, orderBy: blockTimestamp, orderDirection: desc) {
      id
      proposalId
      proposal
      p_title
      p_bodyURI
      p_pType
      p_choices
      p_start
      p_end
      p_eligibilityType
      p_eligibilityToken
      p_eligibilityThreshold
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_PROPOSAL_BY_ID = gql`
  query GetProposalById($proposalId: Bytes!) {
    proposalCreateds(where: { proposalId: $proposalId }) {
      id
      proposalId
      proposal
      p_title
      p_bodyURI
      p_pType
      p_choices
      p_start
      p_end
      p_eligibilityType
      p_eligibilityToken
      p_eligibilityThreshold
      p_includeAbstain
      p_predictionMarketEnabled
      p_predictionToken
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_PROPOSAL_BY_ADDRESS = gql`
  query GetProposalByAddress($proposal: Bytes!) {
    proposalCreateds(where: { proposal: $proposal }) {
      id
      proposalId
      proposal
      spaceId
      p_spaceId
      p_title
      p_bodyURI
      p_pType
      p_choices
      p_start
      p_end
      p_eligibilityType
      p_eligibilityToken
      p_eligibilityThreshold
      p_includeAbstain
      p_predictionMarketEnabled
      p_predictionToken
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_VOTES_BY_PROPOSAL = gql`
  query GetVotesByProposal($proposalId: Bytes!) {
    votes: voteds {
      id
      user
      timestamp
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_USER_VOTES = gql`
  query GetUserVotes($voter: Bytes!) {
    votes: voteds(
      where: { user: $voter }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 20
    ) {
      id
      user
      timestamp
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

const GET_USER_ACTIVITY = gql`
  query GetUserActivity($user: Bytes!) {
    # Votes cast by user
    votes: voteds(
      where: { user: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      user
      timestamp
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
    # Spaces joined by user
    joins: memberJoineds(
      where: { member: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      spaceId
      member
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
    # Admin roles added for user
    adminRoles: adminAddeds(
      where: { admin: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      spaceId
      admin
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
    # Spaces created by user
    spacesCreated: spaceCreateds(
      where: { owner: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      spaceId
      ensName
      displayName
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
    # Space display name updates by user
    displayNameUpdates: spaceDisplayNameUpdateds(
      where: { updatedBy: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      spaceId
      newDisplayName
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
    # Spaces transferred by user (as previous owner)
    spacesTransferred: spaceTransferreds(
      where: { previousOwner: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      spaceId
      newOwner
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
    # Spaces deactivated by user
    spacesDeactivated: spaceDeactivateds(
      where: { id: $user }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 10
    ) {
      id
      spaceId
      blockNumber
      blockTimestamp
      transactionHash
      type: id
    }
  }
`;

const GET_PROPOSALS_BY_SPACES = gql`
  query GetProposalsBySpaces($spaceIds: [Bytes!]!) {
    proposalCreateds(
      where: { spaceId_in: $spaceIds }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 50
    ) {
      id
      proposalId
      spaceId
      proposal
      p_title
      p_bodyURI
      p_pType
      p_choices
      p_start
      p_end
      p_eligibilityType
      p_eligibilityToken
      p_eligibilityThreshold
      blockNumber
      blockTimestamp
      transactionHash
    }
  }
`;

// Hook for spaces owned by an address
export function useSpacesByOwner(ownerAddress, enabled = true) {
  return useQuery({
    queryKey: ['spacesByOwner', ownerAddress],
    queryFn: async () => {
      if (!ownerAddress) return null;
      const result = await request(SUBGRAPH_URL, GET_SPACES_BY_OWNER, { owner: ownerAddress });
      // Transform spaceCreateds to spaces format
      return {
        spaces: result.spaceCreateds.map(space => ({
          ...space,
          createdAt: space.blockTimestamp,
          isActive: true, // Assume active since not deactivated
          memberCount: 0, // Not available in this schema
          adminCount: 0, // Not available in this schema
        }))
      };
    },
    enabled: enabled && !!ownerAddress,
  });
}

// Hook for member space IDs
export function useMemberSpaceIds(memberAddress, enabled = true) {
  return useQuery({
    queryKey: ['memberSpaceIds', memberAddress],
    queryFn: async () => {
      if (!memberAddress) return null;
      return await request(SUBGRAPH_URL, GET_MEMBER_SPACES, { member: memberAddress });
    },
    enabled: enabled && !!memberAddress,
  });
}

// Hook for member spaces details
export function useMemberSpaces(spaceIds, enabled = true) {
  return useQuery({
    queryKey: ['memberSpacesDetails', spaceIds],
    queryFn: async () => {
      if (!spaceIds?.length) return null;
      const result = await request(SUBGRAPH_URL, GET_MEMBER_SPACES_DETAILS, { spaceIds });
      // Transform spaceCreateds to spaces format
      return {
        spaces: result.spaceCreateds.map(space => ({
          ...space,
          createdAt: space.blockTimestamp,
          isActive: true,
          memberCount: 0,
          adminCount: 0,
        }))
      };
    },
    enabled: enabled && !!spaceIds?.length,
  });
}

// Hook for admin space IDs
export function useAdminSpaceIds(adminAddress, enabled = true) {
  return useQuery({
    queryKey: ['adminSpaceIds', adminAddress],
    queryFn: async () => {
      if (!adminAddress) return null;
      return await request(SUBGRAPH_URL, GET_ADMIN_SPACES, { admin: adminAddress });
    },
    enabled: enabled && !!adminAddress,
  });
}

// Hook for admin spaces details
export function useAdminSpaces(spaceIds, enabled = true) {
  return useQuery({
    queryKey: ['adminSpacesDetails', spaceIds],
    queryFn: async () => {
      if (!spaceIds?.length) return null;
      const result = await request(SUBGRAPH_URL, GET_ADMIN_SPACES_DETAILS, { spaceIds });
      // Transform spaceCreateds to spaces format
      return {
        spaces: result.spaceCreateds.map(space => ({
          ...space,
          createdAt: space.blockTimestamp,
          isActive: true,
          memberCount: 0,
          adminCount: 0,
        }))
      };
    },
    enabled: enabled && !!spaceIds?.length,
  });
}

// Hook for single space by ENS name
export function useSpaceByEns(ensName, enabled = true) {
  return useQuery({
    queryKey: ['spaceByEns', ensName],
    queryFn: async () => {
      if (!ensName) return null;
      const normalizedEns = ensName.endsWith('.agora') ? ensName : `${ensName}.agora`;
      const result = await request(SUBGRAPH_URL, GET_SPACE_BY_ENS, { ensName: normalizedEns });
      // Transform spaceCreateds to spaces format
      return {
        spaces: result.spaceCreateds.map(space => ({
          ...space,
          createdAt: space.blockTimestamp,
          isActive: true,
          memberCount: 0,
          adminCount: 0,
        }))
      };
    },
    enabled: enabled && !!ensName,
  });
}

export function useAllSpaces(first = 100, enabled = true) {
  return useQuery({
    queryKey: ['allSpaces', first],
    queryFn: async () => {
      const result = await request(SUBGRAPH_URL, GET_ALL_SPACES, { first });
      // Transform spaceCreateds to spaces format
      return {
        spaces: result.spaceCreateds.map(space => ({
          ...space,
          createdAt: space.blockTimestamp,
          isActive: true,
          memberCount: 0,
          adminCount: 0,
        }))
      };
    },
    enabled,
  });
}

// Hook for latest display name updates for multiple spaces
export function useLatestDisplayNameUpdates(spaceIds, enabled = true) {
  return useQuery({
    queryKey: ['latestDisplayNameUpdates', spaceIds],
    queryFn: async () => {
      if (!spaceIds?.length) return null;
      return await request(SUBGRAPH_URL, GET_LATEST_DISPLAY_NAME_UPDATES, { spaceIds });
    },
    enabled: enabled && !!spaceIds?.length,
  });
}

// Hook for proposals from multiple spaces
export function useProposalsBySpaces(spaceIds, enabled = true) {
  return useQuery({
    queryKey: ['proposalsBySpaces', spaceIds],
    queryFn: async () => {
      if (!spaceIds || spaceIds.length === 0) return { proposalCreateds: [] };
      return await request(SUBGRAPH_URL, GET_PROPOSALS_BY_SPACES, { spaceIds });
    },
    enabled: enabled && !!spaceIds && spaceIds.length > 0
  });
}

// Hook for proposals by space (single space)
export function useProposalsBySpace(spaceId, enabled = true) {
  const { data, ...rest } = useProposalsBySpaces(spaceId ? [spaceId] : [], enabled && !!spaceId);
  return {
    ...rest,
    data: data ? { proposalCreateds: data.proposalCreateds.filter(p => p.spaceId === spaceId) } : null
  };
}

// Hook for single proposal by ID
export function useProposalById(proposalId, enabled = true) {
  return useQuery({
    queryKey: ['proposalById', proposalId],
    queryFn: async () => {
      if (!proposalId) return null;
      return await request(SUBGRAPH_URL, GET_PROPOSAL_BY_ID, { proposalId });
    },
    enabled: enabled && !!proposalId,
  });
}

// Hook for single proposal by address
export function useProposalByAddress(proposalAddress, enabled = true) {
  return useQuery({
    queryKey: ['proposalByAddress', proposalAddress],
    queryFn: async () => {
      if (!proposalAddress) return null;
      return await request(SUBGRAPH_URL, GET_PROPOSAL_BY_ADDRESS, { proposal: proposalAddress });
    },
    enabled: enabled && !!proposalAddress,
  });
}

// Hook for votes by proposal ID
export function useVotesByProposal(proposalId, enabled = true) {
  return useQuery({
    queryKey: ['votesByProposal', proposalId],
    queryFn: async () => {
      if (!proposalId) return null;
      return await request(SUBGRAPH_URL, GET_VOTES_BY_PROPOSAL, { proposalId });
    },
    enabled: enabled && !!proposalId,
  });
}


// Hook for user's votes
export function useUserVotes(voterAddress, enabled = true) {
  return useQuery({
    queryKey: ['userVotes', voterAddress],
    queryFn: async () => {
      return await request(SUBGRAPH_URL, GET_USER_VOTES, { voter: voterAddress });
    },
    enabled: enabled && !!voterAddress
  });
}

// Hook for comprehensive user activity
export function useUserActivity(userAddress, enabled = true) {
  return useQuery({
    queryKey: ['userActivity', userAddress],
    queryFn: async () => {
      if (!userAddress) return null;
      const result = await request(SUBGRAPH_URL, GET_USER_ACTIVITY, { user: userAddress });
      
      // Combine and sort all activities by timestamp
      const activities = [];
      
      // Add votes
      result.votes?.forEach(vote => {
        activities.push({
          id: vote.id,
          type: 'vote',
          timestamp: vote.blockTimestamp,
          blockNumber: vote.blockNumber,
          transactionHash: vote.transactionHash,
          data: vote
        });
      });
      
      // Add joins
      result.joins?.forEach(join => {
        activities.push({
          id: join.id,
          type: 'join',
          timestamp: join.blockTimestamp,
          blockNumber: join.blockNumber,
          transactionHash: join.transactionHash,
          data: join
        });
      });
      
      // Add admin roles
      result.adminRoles?.forEach(role => {
        activities.push({
          id: role.id,
          type: 'admin',
          timestamp: role.blockTimestamp,
          blockNumber: role.blockNumber,
          transactionHash: role.transactionHash,
          data: role
        });
      });
      
      // Add spaces created
      result.spacesCreated?.forEach(space => {
        activities.push({
          id: space.id,
          type: 'space_created',
          timestamp: space.blockTimestamp,
          blockNumber: space.blockNumber,
          transactionHash: space.transactionHash,
          data: space
        });
      });
      
      // Add display name updates
      result.displayNameUpdates?.forEach(update => {
        activities.push({
          id: update.id,
          type: 'display_name_updated',
          timestamp: update.blockTimestamp,
          blockNumber: update.blockNumber,
          transactionHash: update.transactionHash,
          data: update
        });
      });
      
      // Add spaces transferred
      result.spacesTransferred?.forEach(transfer => {
        activities.push({
          id: transfer.id,
          type: 'space_transferred',
          timestamp: transfer.blockTimestamp,
          blockNumber: transfer.blockNumber,
          transactionHash: transfer.transactionHash,
          data: transfer
        });
      });
      
      // Add spaces deactivated
      result.spacesDeactivated?.forEach(deactivation => {
        activities.push({
          id: deactivation.id,
          type: 'space_deactivated',
          timestamp: deactivation.blockTimestamp,
          blockNumber: deactivation.blockNumber,
          transactionHash: deactivation.transactionHash,
          data: deactivation
        });
      });
      
      // Sort by timestamp descending
      activities.sort((a, b) => b.timestamp - a.timestamp);
      
      return { activities };
    },
    enabled: enabled && !!userAddress
  });
}

// Combined hook for all user spaces categorized by role
export function useMemberCounts(spaceIds, enabled = true) {
  return useQuery({
    queryKey: ['memberCounts', spaceIds],
    queryFn: async () => {
      if (!spaceIds || spaceIds.length === 0) return null;
      const result = await request(SUBGRAPH_URL, GET_MEMBER_COUNTS, { spaceIds });
      
      // Count members per space
      const memberCounts = {};
      result.memberJoineds.forEach(member => {
        if (!memberCounts[member.spaceId]) {
          memberCounts[member.spaceId] = new Set();
        }
        memberCounts[member.spaceId].add(member.member.toLowerCase());
      });
      
      // Convert sets to counts
      const counts = {};
      Object.keys(memberCounts).forEach(spaceId => {
        counts[spaceId] = memberCounts[spaceId].size;
      });
      
      return counts;
    },
    enabled: enabled && spaceIds && spaceIds.length > 0,
  });
}

export function useCategorizedSpaces(userAddress, enabled = true) {
  const { data: ownerData, isLoading: ownerLoading, error: ownerError } = useSpacesByOwner(userAddress, enabled);
  const { data: memberSpaceIdsData, isLoading: memberIdsLoading, error: memberIdsError } = useMemberSpaceIds(userAddress, enabled);
  const { data: adminSpaceIdsData, isLoading: adminIdsLoading, error: adminIdsError } = useAdminSpaceIds(userAddress, enabled);

  const memberSpaceIds = memberSpaceIdsData?.memberJoineds?.map(item => item.spaceId) || [];
  const { data: memberSpacesData, isLoading: memberSpacesLoading, error: memberSpacesError } = useMemberSpaces(memberSpaceIds, enabled && memberSpaceIds.length > 0);

  const adminSpaceIds = adminSpaceIdsData?.adminAddeds?.map(item => item.spaceId) || [];
  const { data: adminSpacesData, isLoading: adminSpacesLoading, error: adminSpacesError } = useAdminSpaces(adminSpaceIds, enabled && adminSpaceIds.length > 0);

  // Collect all space IDs to query display name updates
  const allSpaceIds = React.useMemo(() => {
    const ids = new Set();
    
    // Add owned space IDs
    ownerData?.spaces?.forEach(space => ids.add(space.spaceId));
    
    // Add member space IDs
    memberSpacesData?.spaces?.forEach(space => ids.add(space.spaceId));
    
    // Add admin space IDs
    adminSpacesData?.spaces?.forEach(space => ids.add(space.spaceId));
    
    return Array.from(ids);
  }, [ownerData, memberSpacesData, adminSpacesData]);

  // Query latest display name updates for all spaces
  const { data: displayNameUpdatesData } = useLatestDisplayNameUpdates(allSpaceIds, enabled && allSpaceIds.length > 0);

  // Query member counts for all spaces
  const { data: memberCountsData, isLoading: memberCountsLoading, error: memberCountsError } = useMemberCounts(allSpaceIds, enabled && allSpaceIds.length > 0);

  // Create a map of spaceId -> latest display name
  const displayNameMap = React.useMemo(() => {
    const map = new Map();
    if (displayNameUpdatesData?.spaceDisplayNameUpdateds) {
      // Group by spaceId and take the most recent update for each
      const updatesBySpaceId = {};
      displayNameUpdatesData.spaceDisplayNameUpdateds.forEach(update => {
        if (!updatesBySpaceId[update.spaceId] || 
            update.blockTimestamp > updatesBySpaceId[update.spaceId].blockTimestamp) {
          updatesBySpaceId[update.spaceId] = update;
        }
      });
      
      Object.values(updatesBySpaceId).forEach(update => {
        map.set(update.spaceId, update.newDisplayName);
      });
    }
    return map;
  }, [displayNameUpdatesData]);

  // Create a map of spaceId -> member count
  const memberCountMap = React.useMemo(() => {
    return memberCountsData || {};
  }, [memberCountsData]);

  const categorizedSpaces = React.useMemo(() => {
    const spaces = {
      owned: [],
      admin: [],
      member: []
    };

    // Add owned spaces
    if (ownerData?.spaces) {
      spaces.owned = ownerData.spaces.map(space => ({
        ...space,
        displayName: displayNameMap.get(space.spaceId) || space.displayName,
        memberCount: memberCountMap[space.spaceId] || 0,
        role: 'owner'
      }));
    }

    // Add admin spaces (exclude if already owned)
    if (adminSpacesData?.spaces) {
      const ownedIds = new Set(spaces.owned.map(s => s.id));
      spaces.admin = adminSpacesData.spaces
        .filter(space => !ownedIds.has(space.id))
        .map(space => ({
          ...space,
          displayName: displayNameMap.get(space.spaceId) || space.displayName,
          memberCount: memberCountMap[space.spaceId] || 0,
          role: 'admin'
        }));
    }

    // Add member spaces (exclude if already owned or admin)
    if (memberSpacesData?.spaces) {
      const ownedIds = new Set(spaces.owned.map(s => s.id));
      const adminIds = new Set(spaces.admin.map(s => s.id));
      spaces.member = memberSpacesData.spaces
        .filter(space => !ownedIds.has(space.id) && !adminIds.has(space.id))
        .map(space => ({
          ...space,
          displayName: displayNameMap.get(space.spaceId) || space.displayName,
          memberCount: memberCountMap[space.spaceId] || 0,
          role: 'member'
        }));
    }

    return spaces;
  }, [ownerData, memberSpacesData, adminSpacesData, displayNameMap, memberCountMap]);

  const loading = ownerLoading || memberIdsLoading || memberSpacesLoading || adminIdsLoading || adminSpacesLoading || memberCountsLoading;
  const error = ownerError || memberIdsError || memberSpacesError || adminIdsError || adminSpacesError || memberCountsError;

  return {
    categorizedSpaces,
    loading,
    error,
    // Individual data for more granular control if needed
    ownerData,
    memberSpacesData,
    adminSpacesData
  };
}