using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Additive. A plan's lighter week as a setting (on, as plans have run so far) and where a lighter week taken
    /// early began (none).
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261208090000_AddLighterWeek")]
    public partial class AddLighterWeek : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "lighter_week", table: "training_plans", type: "boolean", nullable: false, defaultValue: true);
            migrationBuilder.AddColumn<int>(
                name: "lighter_from", table: "training_plans", type: "integer", nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "lighter_week", table: "training_plans");
            migrationBuilder.DropColumn(name: "lighter_from", table: "training_plans");
        }
    }
}
