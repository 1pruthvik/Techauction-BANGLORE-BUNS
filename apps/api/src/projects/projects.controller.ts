import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ProjectsService } from './projects.service';
import { SaveProjectDto } from '../dto';

@ApiTags('projects')
@Controller('projects')
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({ summary: 'List saved plans for a workspace' })
  list(@Query('workspace') workspace = 'demo') {
    return this.projects.list(workspace);
  }

  @Get(':id')
  get(@Param('id') id: string, @Query('workspace') workspace = 'demo') {
    return this.projects.get(workspace, id);
  }

  @Post()
  @ApiOperation({ summary: 'Create or update a plan (Redis)' })
  save(@Body() dto: SaveProjectDto) {
    return this.projects.save(dto.workspace ?? 'demo', dto.project);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() dto: SaveProjectDto) {
    return this.projects.save(dto.workspace ?? 'demo', { ...dto.project, id });
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Query('workspace') workspace = 'demo') {
    return this.projects.remove(workspace, id);
  }

  @Post(':id/share')
  @ApiOperation({ summary: 'Create a read-only share link (stored in Redis with a TTL)' })
  share(@Param('id') id: string, @Query('workspace') workspace = 'demo') {
    return this.projects.share(workspace, id);
  }
}

@ApiTags('share')
@Controller('share')
export class ShareController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Get(':token')
  get(@Param('token') token: string) {
    return this.projects.shared(token);
  }
}

