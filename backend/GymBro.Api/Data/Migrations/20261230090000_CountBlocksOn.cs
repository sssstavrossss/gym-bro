using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// A plan keeps every early lighter week of its sequence, not only the last, and how many blocks it had had when its
    /// sequence last started again.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261230090000_CountBlocksOn")]
    public partial class CountBlocksOn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int[]>(
                name: "lighter_places",
                table: "training_plans",
                type: "integer[]",
                nullable: false,
                defaultValueSql: "'{}'");
            migrationBuilder.AddColumn<int>(
                name: "blocks_before",
                table: "training_plans",
                type: "integer",
                nullable: false,
                defaultValue: 0);
            migrationBuilder.Sql("UPDATE training_plans SET lighter_places = ARRAY[lighter_from] WHERE lighter_from IS NOT NULL;");
            migrationBuilder.DropColumn(name: "lighter_from", table: "training_plans");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(name: "lighter_from", table: "training_plans", type: "integer", nullable: true);
            migrationBuilder.Sql("UPDATE training_plans SET lighter_from = lighter_places[cardinality(lighter_places)];");
            migrationBuilder.DropColumn(name: "lighter_places", table: "training_plans");
            migrationBuilder.DropColumn(name: "blocks_before", table: "training_plans");
        }
    }
}
