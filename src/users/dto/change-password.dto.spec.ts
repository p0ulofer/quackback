import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordDto } from './change-password.dto';

describe('ChangePasswordDto', () => {
  it('deve passar na validação quando os dados forem válidos', async () => {
    const dto = plainToInstance(ChangePasswordDto, {
      currentPassword: 'senhaAtual123',
      newPassword: 'novaSenha123',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('deve falhar se a nova senha for menor que minLength(6)', async () => {
    const dto = plainToInstance(ChangePasswordDto, {
      currentPassword: 'senhaAtual123',
      newPassword: '123', // Menor que 6 caracteres
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('newPassword');
    expect(errors[0].constraints).toHaveProperty('minLength');
  });

  it('deve falhar se a nova senha for maior que maxLength(128)', async () => {
    const dto = plainToInstance(ChangePasswordDto, {
      currentPassword: 'senhaAtual123',
      newPassword: 'a'.repeat(129), // Maior que 128 caracteres
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].property).toEqual('newPassword');
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it('deve falhar se os campos não forem strings', async () => {
    const dto = plainToInstance(ChangePasswordDto, {
      currentPassword: 123456, // Número em vez de string
      newPassword: true,     // Booleano em vez de string
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(2);
  });
});