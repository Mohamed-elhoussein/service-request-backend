import { Type } from 'class-transformer';
import { IsDefined, IsLatitude, IsLongitude, IsNumber, IsObject, ValidateNested } from 'class-validator';

export class PointDto {
  @IsNumber() @IsLatitude() lat!: number;
  @IsNumber() @IsLongitude() lng!: number;
}

export class CreateRequestDto {
  @IsDefined() @IsObject() @ValidateNested() @Type(() => PointDto) pickup!: PointDto;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => PointDto) destination!: PointDto;
}
