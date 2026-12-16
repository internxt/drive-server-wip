import { type DeepMocked, createMock } from '@golevelup/ts-jest';
import {
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { type Reflector } from '@nestjs/core';
import { type UserUseCases } from '../../user/user.usecase';
import { type SharingService } from '../../sharing/sharing.service';
import { type WorkspacesUsecases } from '../../workspaces/workspaces.usecase';
import { SharingPermissionsGuard } from './sharing-permissions.guard';

import { verifyWithDefaultSecret } from '../../../lib/jwt';
import {
  SharedWithType,
  SharingActionName,
} from '../../sharing/sharing.domain';
import {
  PermissionsMetadataName,
  type PermissionsOptions,
} from './sharing-permissions.decorator';

import {
  newFolder,
  newUser,
  newWorkspace,
  newWorkspaceTeam,
} from '../../../../test/fixtures';
import { v4 } from 'uuid';
import { type SharingAccessTokenData } from './sharings-token.interface';

jest.mock('../../../lib/jwt');

const user = newUser();
const requestedItemUuid = v4();

describe('SharingPermissionsGuard', () => {
  let guard: SharingPermissionsGuard;
  let reflector: DeepMocked<Reflector>;
  let userUseCases: DeepMocked<UserUseCases>;
  let sharingUseCases: DeepMocked<SharingService>;
  let workspaceUseCases: DeepMocked<WorkspacesUsecases>;

  beforeEach(async () => {
    reflector = createMock<Reflector>();
    userUseCases = createMock<UserUseCases>();
    sharingUseCases = createMock<SharingService>();
    workspaceUseCases = createMock<WorkspacesUsecases>();
    sharingUseCases.isItemInNavigationFolder.mockResolvedValue(true);
    guard = new SharingPermissionsGuard(
      reflector,
      userUseCases,
      sharingUseCases,
      workspaceUseCases,
    );
  });

  it('Guard should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('When user is not part of the request, it should deny access', async () => {
    const context = createMockExecutionContext({});

    await expect(guard.canActivate(context)).resolves.toBe(false);
  });

  it('When resources token is invalid, it should throw', async () => {
    mockMetadata(reflector, { action: SharingActionName.UploadFile });

    const context = createMockExecutionContext({
      user,
      headers: { 'internxt-resources-token': 'invalid-token' },
    });
    (verifyWithDefaultSecret as jest.Mock).mockImplementation(
      () => 'invalid-decoded',
    );

    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('When shared item access is verified successfully, then it should proceed to check permissions', async () => {
    const context = createMockExecutionContext({
      user: { uuid: 'requester-uuid' },
      headers: { 'internxt-resources-token': 'valid-token' },
    });
    const owner = newUser({ attributes: { uuid: 'owner-uuid' } });

    const decoded = {
      sharedRootFolderId: 'shared-folder-id',
      workspace: { workspaceId: 'workspace-id' },
      folder: { uuid: 'shared-folder-id', id: 1 },
      owner: { uuid: owner.uuid },
    } as SharingAccessTokenData;

    jest.spyOn(reflector, 'get').mockReturnValue({ action: 'some-action' });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });
    (verifyWithDefaultSecret as jest.Mock).mockReturnValue(decoded);
    jest
      .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
      .mockResolvedValue(true);
    jest.spyOn(userUseCases, 'findByUuid').mockResolvedValue(owner);

    const result = await guard.canActivate(context);
    const request = context.switchToHttp().getRequest();

    expect(result).toBe(true);
    expect(request.isSharedItem).toBe(true);
  });

  it('When shared item ID is not found, then it should throw ForbiddenException', async () => {
    const context = createMockExecutionContext({
      user: { uuid: 'requester-uuid' },
      headers: { 'internxt-resources-token': 'valid-token' },
    });

    const decoded = {
      sharedRootFolderId: undefined,
      owner: { uuid: 'owner-uuid' },
    } as SharingAccessTokenData;

    jest.spyOn(reflector, 'get').mockReturnValue({ action: 'some-action' });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });
    (verifyWithDefaultSecret as jest.Mock).mockReturnValue(decoded);

    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('When workspace and team permissions are valid, it should allow allow', async () => {
    const workspace = newWorkspace();
    const team = newWorkspaceTeam();
    const folder = newFolder();
    mockMetadata(reflector, { action: SharingActionName.UploadFile });

    const context = createMockExecutionContext({
      user,
      headers: { 'internxt-resources-token': 'valid-token' },
    });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });

    (verifyWithDefaultSecret as jest.Mock).mockImplementation(() => ({
      workspace: { workspaceId: workspace.id, teamId: team.id },
      sharedRootFolderId: folder.uuid,
      sharedWithType: SharedWithType.WorkspaceTeam,
      folder: { uuid: folder.uuid, id: folder.id },
      owner: { uuid: user.uuid },
    }));

    jest
      .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
      .mockResolvedValue(true);
    jest.spyOn(userUseCases, 'findByUuid').mockResolvedValue(user);

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('When user is not part of the team, it should throw', async () => {
    const workspace = newWorkspace();
    const team = newWorkspaceTeam();
    const folder = newFolder();
    mockMetadata(reflector, { action: SharingActionName.UploadFile });

    const context = createMockExecutionContext({
      user,
      headers: { 'internxt-resources-token': 'valid-token' },
    });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });

    (verifyWithDefaultSecret as jest.Mock).mockImplementation(() => ({
      workspace: { workspaceId: workspace.id, teamId: team.id },
      sharedRootFolderId: folder.uuid,
      sharedWithType: SharedWithType.WorkspaceTeam,
    }));

    jest
      .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
      .mockResolvedValue(false);

    await expect(guard.canActivate(context)).rejects.toThrow(
      new ForbiddenException('You cannot access this resource'),
    );
  });

  it('When decoded owner is not found, it should throw', async () => {
    const workspace = newWorkspace();
    const team = newWorkspaceTeam();
    const folder = newFolder();
    mockMetadata(reflector, { action: SharingActionName.ViewDetails });

    const context = createMockExecutionContext({
      user,
      headers: { 'internxt-resources-token': 'valid-token' },
    });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });

    (verifyWithDefaultSecret as jest.Mock).mockImplementation(() => ({
      workspace: { workspaceId: workspace.id, teamId: team.id },
      sharedRootFolderId: folder.uuid,
      sharedWithType: SharedWithType.WorkspaceTeam,
      owner: undefined,
    }));

    jest
      .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
      .mockResolvedValue(true);

    await expect(guard.canActivate(context)).rejects.toThrow(
      new ForbiddenException('Owner is required'),
    );
  });

  it('When resource owner is not found, it should throw', async () => {
    const workspace = newWorkspace();
    const team = newWorkspaceTeam();
    const folder = newFolder();
    mockMetadata(reflector, { action: SharingActionName.UploadFile });

    const context = createMockExecutionContext({
      user,
      headers: { 'internxt-resources-token': 'valid-token' },
    });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });

    (verifyWithDefaultSecret as jest.Mock).mockImplementation(() => ({
      workspace: { workspaceId: workspace.id, teamId: team.id },
      sharedRootFolderId: folder.uuid,
      sharedWithType: SharedWithType.WorkspaceTeam,
      folder: { uuid: folder.uuid, id: folder.id },
      owner: { uuid: user.uuid },
    }));

    jest
      .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
      .mockResolvedValue(true);
    jest.spyOn(userUseCases, 'findByUuid').mockResolvedValue(null);

    await expect(guard.canActivate(context)).rejects.toThrow(NotFoundException);
  });

  it('When user has individual permissions, it should allow access', async () => {
    const folder = newFolder();
    mockMetadata(reflector, { action: SharingActionName.UploadFile });

    const context = createMockExecutionContext({
      user,
      headers: { 'internxt-resources-token': 'valid-token' },
    });
    jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
      itemType: 'file',
      itemUuid: requestedItemUuid,
    });

    (verifyWithDefaultSecret as jest.Mock).mockImplementation(() => ({
      sharedRootFolderId: folder.uuid,
      sharedWithType: SharedWithType.WorkspaceTeam,
      folder: { uuid: folder.uuid, id: folder.id },
      owner: { uuid: user.uuid },
    }));

    jest.spyOn(guard, 'isUserAbleToPerfomAction').mockResolvedValue(true);

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  describe('isWorkspaceMemberAbleToPerfomAction', () => {
    it('When workspace member is part of a team that allows the action, it should return true', async () => {
      const workspaceId = v4();
      const sharedRootFolderId = v4();
      const action = SharingActionName.UploadFile;
      const team = newWorkspaceTeam();

      workspaceUseCases.getTeamsUserBelongsTo.mockResolvedValue([team]);

      sharingUseCases.canPerfomAction.mockResolvedValue(true);

      const result = await guard.isWorkspaceMemberAbleToPerfomAction(
        user,
        workspaceId,
        sharedRootFolderId,
        action,
      );

      expect(result).toBe(true);
      expect(sharingUseCases.canPerfomAction).toHaveBeenCalledWith(
        [team.id],
        sharedRootFolderId,
        action,
        SharedWithType.WorkspaceTeam,
      );
      expect(workspaceUseCases.getTeamsUserBelongsTo).toHaveBeenCalledWith(
        user.uuid,
        workspaceId,
      );
    });

    it('When workspace member is not part of a team that allows the action, it should return true', async () => {
      const workspaceId = v4();
      const sharedRootFolderId = v4();
      const action = SharingActionName.UploadFile;
      const team = newWorkspaceTeam();

      workspaceUseCases.getTeamsUserBelongsTo.mockResolvedValue([team]);
      sharingUseCases.canPerfomAction.mockResolvedValue(false);

      const result = await guard.isWorkspaceMemberAbleToPerfomAction(
        user,
        workspaceId,
        sharedRootFolderId,
        action,
      );

      expect(result).toBe(false);
      expect(sharingUseCases.canPerfomAction).toHaveBeenCalledWith(
        [team.id],
        sharedRootFolderId,
        action,
        SharedWithType.WorkspaceTeam,
      );
      expect(workspaceUseCases.getTeamsUserBelongsTo).toHaveBeenCalledWith(
        user.uuid,
        workspaceId,
      );
    });
  });

  describe('isUserAbleToPerfomAction', () => {
    it('When user has permissions for the requested action, it should return true', async () => {
      const sharedRootFolderId = v4();
      const action = SharingActionName.UploadFile;

      sharingUseCases.canPerfomAction.mockResolvedValue(true);

      const result = await guard.isUserAbleToPerfomAction(
        user,
        sharedRootFolderId,
        action,
      );

      expect(result).toBe(true);
      expect(sharingUseCases.canPerfomAction).toHaveBeenCalledWith(
        user.uuid,
        sharedRootFolderId,
        action,
        SharedWithType.Individual,
      );
    });

    it('When user does not have permissions for the requested action, it should return false', async () => {
      const sharedRootFolderId = v4();
      const action = SharingActionName.UploadFile;

      sharingUseCases.canPerfomAction.mockResolvedValue(false);

      const result = await guard.isUserAbleToPerfomAction(
        user,
        sharedRootFolderId,
        action,
      );

      expect(result).toBe(false);
      expect(sharingUseCases.canPerfomAction).toHaveBeenCalledWith(
        user.uuid,
        sharedRootFolderId,
        action,
        SharedWithType.Individual,
      );
    });
  });

  describe('When the request uses a shared folder navigation token', () => {
    const owner = newUser();
    const sharedRootFolder = newFolder();
    const navigationFolder = newFolder({
      attributes: { parentUuid: sharedRootFolder.uuid },
    });
    const navigationToken = {
      sharedRootFolderId: sharedRootFolder.uuid,
      sharedWithType: SharedWithType.Individual,
      folder: { uuid: navigationFolder.uuid, id: navigationFolder.id },
      owner: { uuid: owner.uuid },
    } as SharingAccessTokenData;

    const givenARequestFor = (
      requestedItem: Record<string, unknown>,
      token: SharingAccessTokenData = navigationToken,
    ) => {
      mockMetadata(reflector, { action: SharingActionName.RenameItems });
      (verifyWithDefaultSecret as jest.Mock).mockReturnValue(token);
      jest.spyOn(guard, 'isUserAbleToPerfomAction').mockResolvedValue(true);
      jest
        .spyOn(guard, 'getSharedDataFromRequest')
        .mockReturnValue(requestedItem);
      userUseCases.findByUuid.mockResolvedValue(owner);

      return createMockExecutionContext({
        user,
        headers: { 'internxt-resources-token': 'valid-token' },
      });
    };

    it.each([
      { itemType: 'file', field: 'itemId' },
      { itemType: 'folder', field: 'itemId' },
      { itemType: 'folder', field: 'itemUuid' },
    ])(
      'When the requested $itemType ($field) is in the folder the token was issued for, then it should allow it and act as the owner',
      async ({ itemType, field }) => {
        const context = givenARequestFor({
          [field]: requestedItemUuid,
          itemType,
        });
        sharingUseCases.isItemInNavigationFolder.mockResolvedValue(true);

        await expect(guard.canActivate(context)).resolves.toBe(true);

        expect(sharingUseCases.isItemInNavigationFolder).toHaveBeenCalledWith(
          { itemId: requestedItemUuid, itemType },
          navigationFolder.uuid,
        );
        expect(context.switchToHttp().getRequest().user).toBe(owner);
      },
    );

    it.each([
      { share: 'a personal share', workspace: undefined },
      { share: 'a workspace team share', workspace: { workspaceId: v4() } },
    ])(
      'When access is granted through $share, then it should remember who made the request and the workspace of the token',
      async ({ workspace }) => {
        const context = givenARequestFor({
          itemId: requestedItemUuid,
          itemType: 'folder',
        });
        (verifyWithDefaultSecret as jest.Mock).mockReturnValue({
          ...navigationToken,
          workspace,
        });
        jest
          .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
          .mockResolvedValue(true);

        await expect(guard.canActivate(context)).resolves.toBe(true);

        expect(context.switchToHttp().getRequest().sharingContext).toEqual({
          caller: user,
          workspaceId: workspace?.workspaceId,
        });
      },
    );

    it('When the guard runs again on the same request, then it should keep the original caller', async () => {
      const originalCaller = newUser();
      const context = givenARequestFor({
        itemId: requestedItemUuid,
        itemType: 'folder',
      });
      const request = context.switchToHttp().getRequest();
      request.sharingContext = { caller: originalCaller, workspaceId: v4() };

      await expect(guard.canActivate(context)).resolves.toBe(true);

      expect(request.sharingContext.caller).toBe(originalCaller);
    });

    it('When the requested item is outside the folder the token was issued for, then it should deny access without acting as the owner', async () => {
      const context = givenARequestFor({
        itemId: requestedItemUuid,
        itemType: 'folder',
      });
      sharingUseCases.isItemInNavigationFolder.mockResolvedValue(false);

      await expect(guard.canActivate(context)).rejects.toThrow(
        new ForbiddenException('You cannot access this resource'),
      );
      expect(context.switchToHttp().getRequest().user).toBe(user);
    });

    it('When the user has no permission on the shared folder, then it should deny access before checking where the item is', async () => {
      const context = givenARequestFor({
        itemId: requestedItemUuid,
        itemType: 'folder',
      });
      jest.spyOn(guard, 'isUserAbleToPerfomAction').mockResolvedValue(false);

      await expect(guard.canActivate(context)).rejects.toThrow(
        new ForbiddenException('You cannot access this resource'),
      );
      expect(sharingUseCases.isItemInNavigationFolder).not.toHaveBeenCalled();
    });

    it('When the token does not say which folder it was issued for, then it should deny access', async () => {
      const context = givenARequestFor(
        { itemId: requestedItemUuid, itemType: 'folder' },
        { ...navigationToken, folder: undefined },
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        new ForbiddenException('You cannot access this resource'),
      );
      expect(sharingUseCases.isItemInNavigationFolder).not.toHaveBeenCalled();
    });

    it('When the endpoint does not declare the requested item, then it should deny access', async () => {
      const context = givenARequestFor({});

      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
      expect(sharingUseCases.isItemInNavigationFolder).not.toHaveBeenCalled();
    });

    it('When the requested item id is not a valid uuid, then it should deny access', async () => {
      const context = givenARequestFor({
        itemId: 'not-a-uuid',
        itemType: 'file',
      });

      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
      expect(sharingUseCases.isItemInNavigationFolder).not.toHaveBeenCalled();
    });

    it('When the token is a shared item token, then it should not check the shared folder scope', async () => {
      const workspace = newWorkspace();
      mockMetadata(reflector, { action: SharingActionName.ViewDetails });
      (verifyWithDefaultSecret as jest.Mock).mockReturnValue({
        isSharedItem: true,
        workspace: { workspaceId: workspace.id },
      });
      jest.spyOn(guard, 'getSharedDataFromRequest').mockReturnValue({
        itemUuid: requestedItemUuid,
        itemType: 'folder',
      });
      jest
        .spyOn(guard, 'isWorkspaceMemberAbleToPerfomAction')
        .mockResolvedValue(true);
      jest.spyOn(guard, 'getOwnerByItemUuid').mockResolvedValue(owner);
      const context = createMockExecutionContext({
        user,
        headers: { 'internxt-resources-token': 'valid-token' },
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(sharingUseCases.isItemInNavigationFolder).not.toHaveBeenCalled();
    });
  });

  describe('getOwnerByItemUuid', () => {
    const itemUuid = 'item-uuid';
    const owner = newUser();
    const sharing = { ownerId: owner.uuid } as any;

    it('When sharing is found, then return the owner', async () => {
      jest.spyOn(sharingUseCases, 'findSharingBy').mockResolvedValue(sharing);
      jest.spyOn(userUseCases, 'getUser').mockResolvedValue(owner);

      const result = await guard.getOwnerByItemUuid(itemUuid);
      expect(result).toEqual(owner);
      expect(sharingUseCases.findSharingBy).toHaveBeenCalledWith({
        itemId: itemUuid,
      });
      expect(userUseCases.getUser).toHaveBeenCalledWith(owner.uuid);
    });

    it('When sharing is not found, then throw an error', async () => {
      jest.spyOn(sharingUseCases, 'findSharingBy').mockResolvedValue(null);

      await expect(guard.getOwnerByItemUuid(itemUuid)).rejects.toThrow(
        'Sharing item not found',
      );
      expect(sharingUseCases.findSharingBy).toHaveBeenCalledWith({
        itemId: itemUuid,
      });
    });

    it('When findSharingBy throws an error, then propagate the error', async () => {
      const errorMessage = 'Database error';

      jest
        .spyOn(sharingUseCases, 'findSharingBy')
        .mockRejectedValue(new Error(errorMessage));

      await expect(guard.getOwnerByItemUuid(itemUuid)).rejects.toThrow(
        errorMessage,
      );
      expect(sharingUseCases.findSharingBy).toHaveBeenCalledWith({
        itemId: itemUuid,
      });
    });

    it('When getUser throws an error, then propagate the error', async () => {
      const errorMessage = 'User not found';

      jest.spyOn(sharingUseCases, 'findSharingBy').mockResolvedValue(sharing);
      jest
        .spyOn(userUseCases, 'getUser')
        .mockRejectedValue(new Error(errorMessage));

      await expect(guard.getOwnerByItemUuid(itemUuid)).rejects.toThrow(
        errorMessage,
      );
      expect(sharingUseCases.findSharingBy).toHaveBeenCalledWith({
        itemId: itemUuid,
      });
      expect(userUseCases.getUser).toHaveBeenCalledWith(owner.uuid);
    });
  });

  describe('getSharedDataFromRequest', () => {
    it('When called, then return extracted data', () => {
      const request = { headers: {}, body: {} } as Request;
      const context = {} as ExecutionContext;
      const extractedData = { someData: 'value' };

      jest
        .spyOn(guard, 'getSharedDataFromRequest')
        .mockReturnValue(extractedData);

      const result = guard.getSharedDataFromRequest(request, context);
      expect(result).toEqual(extractedData);
    });
  });
});

const createMockExecutionContext = (requestData: any): ExecutionContext => {
  return {
    getHandler: () => ({
      name: 'endPointHandler',
    }),
    switchToHttp: () => ({
      getRequest: () => requestData,
    }),
  } as unknown as ExecutionContext;
};

const mockMetadata = (reflector: Reflector, metadata: PermissionsOptions) => {
  jest.spyOn(reflector, 'get').mockImplementation((key) => {
    if (key === PermissionsMetadataName) {
      return metadata;
    }
  });
};
